// js/features/live-unban-appeals.js • Entbannungsanträge für gebannte Zuschauer (Punkt 62)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { validateInputOrAlert } from './moderation.js';
import { getModDbLabel } from './live-moderation-i18n.js';
import {
  isSanctionCurrentlyActive,
  readLocalStreamTimeouts,
  closeStreamSanctionConfirmModal
} from './live-sanctions.js';

const LOCAL_APPEALS_CACHE_KEY = 'pure_logic_unban_appeals_v1';
const LOCAL_APPEALS_QUEUE_KEY = 'pure_logic_unban_appeals_queue_v1';
const LOCAL_TIMEOUTS_KEY = 'pure_logic_stream_timeouts_v1';
const LOCAL_MOD_DB_CACHE_KEY = 'pure_logic_streamer_mod_db_v1';

let myAppealsCache = [];
let myActiveBansCache = [];
let lastFocusedBeforeAppealModal = null;

function canUseNetwork() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;').replace(/"/g, '&quot;');
}

function formatDateTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function readCachedAppeals(scopeKey) {
  try {
    const raw = localStorage.getItem(LOCAL_APPEALS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return Array.isArray(parsed?.[scopeKey]) ? parsed[scopeKey] : [];
  } catch (_e) {
    return [];
  }
}

function writeCachedAppeals(scopeKey, rows) {
  if (!scopeKey) return;
  try {
    const raw = localStorage.getItem(LOCAL_APPEALS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const map = parsed && typeof parsed === 'object' ? parsed : {};
    map[scopeKey] = (rows || []).slice(0, 200);
    localStorage.setItem(LOCAL_APPEALS_CACHE_KEY, JSON.stringify(map));
  } catch (_e) {}
}

function readAppealQueue() {
  try {
    const raw = localStorage.getItem(LOCAL_APPEALS_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) {
    return [];
  }
}

function writeAppealQueue(items) {
  try { localStorage.setItem(LOCAL_APPEALS_QUEUE_KEY, JSON.stringify((items || []).slice(-50))); } catch (_e) {}
}

function removeBanFromLocalCaches(sanctionId, caseNumber, hostEmail) {
  try {
    const rawLocal = localStorage.getItem(LOCAL_TIMEOUTS_KEY);
    if (rawLocal) {
      const list = JSON.parse(rawLocal);
      if (Array.isArray(list)) {
        const filtered = list.filter((item) => String(item.case_number || '') !== String(caseNumber) && String(item.id || '') !== String(sanctionId));
        localStorage.setItem(LOCAL_TIMEOUTS_KEY, JSON.stringify(filtered));
      }
    }
  } catch (_e) {}
  try {
    const normHost = String(hostEmail || '').trim().toLowerCase();
    const rawDb = localStorage.getItem(LOCAL_MOD_DB_CACHE_KEY);
    if (rawDb && normHost) {
      const parsed = JSON.parse(rawDb);
      if (Array.isArray(parsed?.[normHost])) {
        parsed[normHost] = parsed[normHost].map((item) => {
          if (String(item.case_number || '') === String(caseNumber) || (sanctionId && String(item.id || '') === String(sanctionId))) {
            return { ...item, status: 'revoked', revoked_by: normHost, revoked_at: new Date().toISOString(), revoke_reason: 'Entbannungsantrag genehmigt' };
          }
          return item;
        });
        localStorage.setItem(LOCAL_MOD_DB_CACHE_KEY, JSON.stringify(parsed));
      }
    }
  } catch (_e) {}
}

async function loadMyActiveBans() {
  const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!myEmail) return [];
  const nowMs = Date.now();
  const byCase = new Map();
  readLocalStreamTimeouts()
    .filter((e) => e.action_type === 'ban' && String(e.target_email || '').toLowerCase() === myEmail && isSanctionCurrentlyActive(e, nowMs))
    .forEach((e) => { if (e.case_number) byCase.set(String(e.case_number).toUpperCase(), e); });

  if (canUseNetwork()) {
    try {
      const { data, error } = await _supabase
        .from('live_stream_moderations')
        .select('*')
        .ilike('target_email', myEmail)
        .eq('action_type', 'ban')
        .order('created_at', { ascending: false })
        .limit(40);
      if (!error && Array.isArray(data)) {
        data.filter((row) => isSanctionCurrentlyActive(row, nowMs)).forEach((row) => {
          if (row.case_number) byCase.set(String(row.case_number).toUpperCase(), row);
        });
      }
    } catch (_e) {}
  }
  myActiveBansCache = Array.from(byCase.values());
  return myActiveBansCache;
}

async function resolveBanByCaseNumber(caseNumber) {
  const cleanCase = String(caseNumber || '').trim().toUpperCase();
  const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!cleanCase || !myEmail) return null;

  const localHit = readLocalStreamTimeouts().find((e) =>
    String(e.case_number || '').trim().toUpperCase() === cleanCase &&
    e.action_type === 'ban' &&
    String(e.target_email || '').toLowerCase() === myEmail
  );

  if (canUseNetwork()) {
    try {
      const { data, error } = await _supabase
        .from('live_stream_moderations')
        .select('*')
        .ilike('case_number', cleanCase)
        .ilike('target_email', myEmail)
        .eq('action_type', 'ban')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!error && data) return data;
      if (error && isNetworkError(error)) renderOfflineBanner(true);
    } catch (err) {
      if (isNetworkError(err)) renderOfflineBanner(true);
    }
  }
  return localHit || null;
}

export async function fetchMyUnbanAppeals() {
  const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!myEmail) return [];
  const scopeKey = `appellant:${myEmail}`;
  const cached = readCachedAppeals(scopeKey);
  const queued = readAppealQueue().filter((q) => String(q.appellant_email || '').toLowerCase() === myEmail);

  if (!canUseNetwork()) {
    myAppealsCache = mergeAppeals(queued, cached);
    return myAppealsCache;
  }

  try {
    const { data, error } = await _supabase
      .from('live_stream_unban_appeals')
      .select('*')
      .ilike('appellant_email', myEmail)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) {
      if (isNetworkError(error)) renderOfflineBanner(true);
      myAppealsCache = mergeAppeals(queued, cached);
      return myAppealsCache;
    }
    const merged = mergeAppeals(queued, data || []);
    writeCachedAppeals(scopeKey, data || []);
    myAppealsCache = merged;
    return merged;
  } catch (err) {
    if (isNetworkError(err)) renderOfflineBanner(true);
    myAppealsCache = mergeAppeals(queued, cached);
    return myAppealsCache;
  }
}

function mergeAppeals(primaryList, secondaryList) {
  const map = new Map();
  (secondaryList || []).forEach((item) => { if (item?.id || item?.case_number) map.set(String(item.id || `q_${item.case_number}_${item.created_at}`), item); });
  (primaryList || []).forEach((item) => { if (item?.id || item?.case_number) map.set(String(item.id || `q_${item.case_number}_${item.created_at}`), item); });
  return Array.from(map.values()).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
}

export async function flushPendingUnbanAppeals() {
  if (!canUseNetwork() || !state.currentUserEmail) return 0;
  const queue = readAppealQueue();
  if (queue.length === 0) return 0;

  const remaining = [];
  let sentCount = 0;
  for (const item of queue) {
    try {
      const payload = { ...item };
      delete payload._offlineQueued;
      const { error } = await _supabase.from('live_stream_unban_appeals').insert([payload]);
      if (error) {
        if (!/duplicate|uniq_pending/i.test(error.message || '')) remaining.push(item);
      } else {
        sentCount += 1;
      }
    } catch (_e) {
      remaining.push(item);
    }
  }
  writeAppealQueue(remaining);
  return sentCount;
}

function ensureUnbanAppealModalInDom() {
  let overlay = document.getElementById('unban-appeal-modal');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'unban-appeal-modal';
  overlay.className = 'moddb-modal-overlay hidden';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'unban-appeal-title');
  overlay.innerHTML = `
    <div class="container-box moddb-modal-shell appeal-modal-shell">
      <div class="moddb-modal-header">
        <div>
          <h3 id="unban-appeal-title" class="moddb-modal-title">${escapeHtml(getModDbLabel('unbanAppealModalTitle', '🙏 Entbannungsantrag stellen'))}</h3>
          <p class="moddb-modal-subtitle">${escapeHtml(getModDbLabel('unbanAppealModalSubtitle', 'Gib deine Fallnummer und eine sachliche Nachricht an den Streamer ein.'))}</p>
        </div>
        <button type="button" class="moddb-close-btn" onclick="closeUnbanAppealModal()" aria-label="Entbannungsantrag schließen">✕</button>
      </div>

      <div id="unban-active-bans-box" class="appeal-active-bans hidden"></div>

      <div class="appeal-form-group">
        <label for="unban-appeal-case-input" class="appeal-label">${escapeHtml(getModDbLabel('unbanAppealCaseLabel', 'Fallnummer (z. B. BAN-...)'))}</label>
        <input type="text" id="unban-appeal-case-input" placeholder="${escapeAttr(getModDbLabel('unbanAppealCasePlaceholder', 'BAN-20250101-XXXXXX'))}" autocomplete="off">
      </div>

      <div class="appeal-form-group">
        <label for="unban-appeal-message-input" class="appeal-label">${escapeHtml(getModDbLabel('unbanAppealMsgLabel', 'Nachricht an den Streamer'))}</label>
        <textarea id="unban-appeal-message-input" rows="4" maxlength="600" placeholder="${escapeAttr(getModDbLabel('unbanAppealMsgPlaceholder', 'Erkläre sachlich, warum der Bann aufgehoben werden soll...'))}" style="resize:vertical;"></textarea>
      </div>

      <div id="unban-appeal-error" class="hidden appeal-error-box" role="alert"></div>

      <div class="appeal-actions-row">
        <button type="button" id="unban-appeal-submit-btn" class="btn" onclick="submitUnbanAppeal()">${escapeHtml(getModDbLabel('unbanAppealSubmitBtn', '📨 Antrag absenden'))}</button>
        <button type="button" class="btn btn-secondary" style="width:auto;" onclick="closeUnbanAppealModal()">Abbrechen</button>
      </div>

      <div class="appeal-history-section">
        <h4 class="appeal-history-title">${escapeHtml(getModDbLabel('unbanAppealMyListTitle', 'Meine Entbannungsanträge'))}</h4>
        <div id="unban-appeal-my-list" class="appeal-history-list" aria-live="polite"></div>
      </div>
    </div>
  `;
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeUnbanAppealModal(); });
  document.body.appendChild(overlay);
  return overlay;
}

function renderActiveBansChips() {
  const box = document.getElementById('unban-active-bans-box');
  if (!box) return;
  if (!myActiveBansCache.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = `<div class="appeal-chips-label">Deine aktiven Bans (zum Auswählen antippen):</div><div class="appeal-chips-row">${myActiveBansCache.map((b) => {
    const hostName = b.host_email ? `@${String(b.host_email).split('@')[0]}` : 'Streamer';
    const cNo = String(b.case_number || '');
    return `<button type="button" class="appeal-ban-chip" onclick="selectUnbanAppealCase('${escapeAttr(cNo)}')">🚫 ${escapeHtml(hostName)} • <code>${escapeHtml(cNo)}</code></button>`;
  }).join('')}</div>`;
}

function getAppealStatusBadge(status) {
  if (status === 'approved') return `<span class="moddb-status-pill is-revoked">${escapeHtml(getModDbLabel('unbanAppealStatusApproved', '✅ Genehmigt'))}</span>`;
  if (status === 'rejected') return `<span class="moddb-status-pill is-rejected">${escapeHtml(getModDbLabel('unbanAppealStatusRejected', '❌ Abgelehnt'))}</span>`;
  return `<span class="moddb-status-pill is-pending">${escapeHtml(getModDbLabel('unbanAppealStatusPending', '⏳ Offen'))}</span>`;
}

function renderMyAppealsList() {
  const listEl = document.getElementById('unban-appeal-my-list');
  if (!listEl) return;
  if (!myAppealsCache.length) {
    listEl.innerHTML = `<div class="moddb-empty-state">${escapeHtml(getModDbLabel('unbanAppealEmpty', 'Keine Entbannungsanträge vorhanden.'))}</div>`;
    return;
  }
  listEl.innerHTML = myAppealsCache.map((a) => {
    const hostShort = a.host_email ? `@${String(a.host_email).split('@')[0]}` : '-';
    const queueNote = a._offlineQueued ? '<span class="campus-badge warning">📡 Offline vorgemerkt</span>' : '';
    const noteHtml = a.decision_note ? `<div class="appeal-decision-note">💬 Antwort Streamer: ${escapeHtml(a.decision_note)}</div>` : '';
    const withdrawBtn = a.status === 'pending' && !a._offlineQueued
      ? `<button type="button" class="btn btn-secondary btn-sm" onclick="withdrawUnbanAppeal('${escapeAttr(String(a.id))}')">🗑️ Zurückziehen</button>`
      : '';
    return `
      <div class="appeal-item-card">
        <div class="appeal-item-top">
          <div class="moddb-card-badges">${getAppealStatusBadge(a.status)} ${queueNote}</div>
          <span class="moddb-date-label">${escapeHtml(formatDateTime(a.created_at))}</span>
        </div>
        <div class="appeal-item-meta">Streamer: <strong>${escapeHtml(hostShort)}</strong> • Fall: <code>${escapeHtml(a.case_number || '-')}</code></div>
        <div class="appeal-item-msg">${escapeHtml(a.message || '')}</div>
        ${noteHtml}
        ${withdrawBtn ? `<div class="appeal-item-actions">${withdrawBtn}</div>` : ''}
      </div>
    `;
  }).join('');
}

export function selectUnbanAppealCase(caseNumber) {
  const input = document.getElementById('unban-appeal-case-input');
  if (input) {
    input.value = String(caseNumber || '').trim().toUpperCase();
    document.getElementById('unban-appeal-message-input')?.focus();
  }
}

export async function openUnbanAppealModal(prefillCaseNumber = '') {
  if (!state.currentUserEmail) {
    alert('Bitte logge dich zuerst ein, um einen Entbannungsantrag zu stellen.');
    return;
  }
  closeStreamSanctionConfirmModal();
  const modal = ensureUnbanAppealModalInDom();
  lastFocusedBeforeAppealModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const caseInput = document.getElementById('unban-appeal-case-input');
  const msgInput = document.getElementById('unban-appeal-message-input');
  const errBox = document.getElementById('unban-appeal-error');
  if (caseInput) caseInput.value = String(prefillCaseNumber || '').trim().toUpperCase();
  if (msgInput) msgInput.value = '';
  if (errBox) { errBox.textContent = ''; errBox.classList.add('hidden'); }

  modal.classList.remove('hidden');
  await Promise.all([loadMyActiveBans(), fetchMyUnbanAppeals()]);
  renderActiveBansChips();
  renderMyAppealsList();

  requestAnimationFrame(() => {
    if (prefillCaseNumber && msgInput) msgInput.focus();
    else caseInput?.focus();
  });
}

export function closeUnbanAppealModal() {
  document.getElementById('unban-appeal-modal')?.classList.add('hidden');
  if (lastFocusedBeforeAppealModal && lastFocusedBeforeAppealModal.isConnected) {
    lastFocusedBeforeAppealModal.focus();
  }
  lastFocusedBeforeAppealModal = null;
}

export async function submitUnbanAppeal() {
  const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  const caseNumber = String(document.getElementById('unban-appeal-case-input')?.value || '').trim().toUpperCase();
  const message = String(document.getElementById('unban-appeal-message-input')?.value || '').trim();
  const errBox = document.getElementById('unban-appeal-error');
  const showErr = (msg) => { if (errBox) { errBox.textContent = msg; errBox.classList.remove('hidden'); } else alert(msg); };
  if (errBox) { errBox.textContent = ''; errBox.classList.add('hidden'); }

  if (!myEmail) { showErr('Nicht eingeloggt.'); return; }
  if (!caseNumber || caseNumber.length < 4) { showErr('Bitte gib deine gültige Fallnummer ein (z. B. BAN-...).'); return; }
  if (!message || message.length < 10) { showErr('Bitte schreibe mindestens 10 Zeichen an den Streamer.'); return; }
  if (!validateInputOrAlert(message)) return;

  const submitBtn = document.getElementById('unban-appeal-submit-btn');
  if (submitBtn) submitBtn.disabled = true;

  try {
    const banRecord = await resolveBanByCaseNumber(caseNumber);
    if (!banRecord) {
      showErr('Zu dieser Fallnummer wurde kein aktiver Bann für deinen Account gefunden.');
      return;
    }
    if (!isSanctionCurrentlyActive(banRecord, Date.now())) {
      showErr('Dieser Bann ist bereits abgelaufen oder wurde schon aufgehoben.');
      return;
    }

    const existingPending = myAppealsCache.find((a) =>
      String(a.case_number || '').trim().toUpperCase() === caseNumber && a.status === 'pending'
    );
    if (existingPending) {
      showErr('Für diese Fallnummer liegt bereits ein offener Entbannungsantrag vor.');
      return;
    }

    const newAppeal = {
      id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `appeal_${Date.now()}`,
      sanction_id: banRecord.id ? String(banRecord.id) : null,
      case_number: caseNumber,
      stream_id: banRecord.stream_id ? String(banRecord.stream_id) : null,
      host_email: String(banRecord.host_email || '').trim().toLowerCase(),
      appellant_email: myEmail,
      message,
      status: 'pending',
      created_at: new Date().toISOString()
    };

    if (!canUseNetwork()) {
      renderOfflineBanner(true);
      const q = readAppealQueue();
      q.push({ ...newAppeal, _offlineQueued: true });
      writeAppealQueue(q);
      await fetchMyUnbanAppeals();
      renderMyAppealsList();
      if (document.getElementById('unban-appeal-message-input')) document.getElementById('unban-appeal-message-input').value = '';
      alert('📡 Offline: Dein Entbannungsantrag wurde vorgemerkt und wird bei Verbindung automatisch gesendet.');
      return;
    }

    const { error } = await _supabase.from('live_stream_unban_appeals').insert([newAppeal]);
    if (error) {
      if (isNetworkError(error)) {
        renderOfflineBanner(true);
        const q = readAppealQueue();
        q.push({ ...newAppeal, _offlineQueued: true });
        writeAppealQueue(q);
      } else if (/duplicate|uniq_pending/i.test(error.message || '')) {
        showErr('Für diese Fallnummer ist bereits ein Antrag in Bearbeitung.');
        return;
      } else {
        showErr(`Fehler beim Senden: ${error.message || 'Unbekannter Fehler'}`);
        return;
      }
    }

    if (document.getElementById('unban-appeal-message-input')) document.getElementById('unban-appeal-message-input').value = '';
    await fetchMyUnbanAppeals();
    renderMyAppealsList();
    alert(`🙏 Entbannungsantrag für Fall ${caseNumber} an @${newAppeal.host_email.split('@')[0]} gesendet!`);
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

export async function withdrawUnbanAppeal(appealId) {
  const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!myEmail || !appealId) return;
  if (!canUseNetwork()) { alert('Anträge können nur online zurückgezogen werden.'); return; }
  if (!confirm('Offenen Entbannungsantrag wirklich zurückziehen?')) return;
  try {
    const { error } = await _supabase.from('live_stream_unban_appeals').delete().eq('id', appealId).ilike('appellant_email', myEmail);
    if (error) {
      if (isNetworkError(error)) renderOfflineBanner(true);
      alert('Konnte nicht zurückgezogen werden.');
      return;
    }
    await fetchMyUnbanAppeals();
    renderMyAppealsList();
  } catch (_e) {}
}

export async function fetchStreamerUnbanAppeals(hostEmail) {
  const normHost = String(hostEmail || state.currentUserEmail || '').trim().toLowerCase();
  if (!normHost) return [];
  const scopeKey = `host:${normHost}`;
  const cached = readCachedAppeals(scopeKey);
  if (!canUseNetwork()) return cached;
  try {
    const { data, error } = await _supabase
      .from('live_stream_unban_appeals')
      .select('*')
      .ilike('host_email', normHost)
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      if (isNetworkError(error)) renderOfflineBanner(true);
      return cached;
    }
    writeCachedAppeals(scopeKey, data || []);
    return data || [];
  } catch (err) {
    if (isNetworkError(err)) renderOfflineBanner(true);
    return cached;
  }
}

export async function decideStreamerUnbanAppeal(appeal, decision, decisionNote = '') {
  const hostEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!hostEmail || !appeal?.id) return false;
  if (!['approved', 'rejected'].includes(decision)) return false;
  const cleanNote = String(decisionNote || '').trim();
  if (cleanNote && !validateInputOrAlert(cleanNote)) return false;

  if (!canUseNetwork()) {
    renderOfflineBanner(true);
    alert('📡 Entbannungsanträge können nur bei aktiver Internetverbindung entschieden werden.');
    return false;
  }

  const nowIso = new Date().toISOString();
  const { error: appealErr } = await _supabase
    .from('live_stream_unban_appeals')
    .update({
      status: decision,
      decision_note: cleanNote || null,
      reviewed_by: hostEmail,
      reviewed_at: nowIso,
      updated_at: nowIso
    })
    .eq('id', appeal.id);

  if (appealErr) {
    if (isNetworkError(appealErr)) renderOfflineBanner(true);
    alert(`Fehler beim Speichern der Entscheidung: ${appealErr.message || 'Unbekannt'}`);
    return false;
  }

  if (decision === 'approved') {
    const revokeReason = cleanNote ? `Entbannungsantrag genehmigt: ${cleanNote}` : 'Entbannungsantrag genehmigt';
    const modPatch = { status: 'revoked', revoked_by: hostEmail, revoked_at: nowIso, revoke_reason: revokeReason };
    try {
      let modQuery = _supabase.from('live_stream_moderations').update(modPatch);
      modQuery = appeal.sanction_id ? modQuery.eq('id', appeal.sanction_id) : modQuery.ilike('case_number', appeal.case_number).ilike('host_email', hostEmail);
      const res = await modQuery;
      if (res.error && /revoked_by|revoked_at|revoke_reason/i.test(res.error.message || '')) {
        let fallbackQ = _supabase.from('live_stream_moderations').update({ status: 'revoked' });
        fallbackQ = appeal.sanction_id ? fallbackQ.eq('id', appeal.sanction_id) : fallbackQ.ilike('case_number', appeal.case_number).ilike('host_email', hostEmail);
        await fallbackQ;
      }
    } catch (_e) {}
    removeBanFromLocalCaches(appeal.sanction_id, appeal.case_number, hostEmail);
  }
  return true;
}

window.openUnbanAppealModal = openUnbanAppealModal;
window.closeUnbanAppealModal = closeUnbanAppealModal;
window.selectUnbanAppealCase = selectUnbanAppealCase;
window.submitUnbanAppeal = submitUnbanAppeal;
window.withdrawUnbanAppeal = withdrawUnbanAppeal;