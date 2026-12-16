// js/features/live-moderation-history.js • Durchsuchbare Streamer-Datenbank für Mutes, Timeouts, Bans & Entbannungsanträge (Punkt 61 & 62)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { validateInputOrAlert } from './moderation.js';
import {
  isSanctionCurrentlyActive,
  readLocalStreamTimeouts,
  formatSanctionDurationText,
  formatSanctionExpiryDate,
  formatRemainingTimeoutLabel
} from './live-sanctions.js';
import { getStreamerModerationEmailLogs } from './live-moderation-mail.js';
import { getModDbLabel } from './live-moderation-i18n.js';
import { fetchStreamerUnbanAppeals, decideStreamerUnbanAppeal } from './live-unban-appeals.js';

const LOCAL_MOD_DB_CACHE_KEY = 'pure_logic_streamer_mod_db_v1';
const LOCAL_TIMEOUTS_KEY = 'pure_logic_stream_timeouts_v1';

let dbEntries = [];
let appealEntries = [];
let mailStatusByCase = new Map();
let activeDbTab = 'sanctions';
let currentTypeFilter = 'all';
let currentStatusFilter = 'all';
let currentAppealStatusFilter = 'all';
let currentSortOrder = 'newest';
let currentSearchQuery = '';
let lastFocusedBeforeDbModal = null;

function canUseNetwork() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;').replace(/"/g, '&quot;');
}

function highlightMatch(text, query) {
  const safeText = escapeHtml(text || '');
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery || cleanQuery.length < 2) return safeText;
  const escapedRegex = cleanQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return safeText.replace(new RegExp(`(${escapedRegex})`, 'gi'), '<mark class="moddb-highlight">$1</mark>');
  } catch (_e) {
    return safeText;
  }
}

function readLocalModDbCache(hostEmail) {
  const normHost = String(hostEmail || '').trim().toLowerCase();
  try {
    const raw = localStorage.getItem(LOCAL_MOD_DB_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const list = Array.isArray(parsed?.[normHost]) ? parsed[normHost] : [];
    const activeLocal = readLocalStreamTimeouts().filter((e) => String(e.host_email || '').toLowerCase() === normHost);
    const merged = new Map();
    list.forEach((item) => { if (item?.id || item?.case_number) merged.set(String(item.id || item.case_number), item); });
    activeLocal.forEach((item) => { if (item?.id || item?.case_number) merged.set(String(item.id || item.case_number), item); });
    return Array.from(merged.values());
  } catch (_e) {
    return [];
  }
}

function writeLocalModDbCache(hostEmail, entries) {
  const normHost = String(hostEmail || '').trim().toLowerCase();
  if (!normHost) return;
  try {
    const raw = localStorage.getItem(LOCAL_MOD_DB_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const map = parsed && typeof parsed === 'object' ? parsed : {};
    map[normHost] = (entries || []).slice(0, 400);
    localStorage.setItem(LOCAL_MOD_DB_CACHE_KEY, JSON.stringify(map));
  } catch (_e) {}
}

function getEffectiveEntryState(entry, nowMs = Date.now()) {
  if (!entry) return 'expired';
  if (entry.status === 'revoked') return 'revoked';
  if (isSanctionCurrentlyActive(entry, nowMs)) return 'active';
  return 'expired';
}

function getActionMeta(actionType) {
  const type = String(actionType || '').toLowerCase();
  if (type === 'ban') return { icon: '🚫', label: 'Stream-Bann', badgeClass: 'is-ban' };
  if (type === 'timeout') return { icon: '⏳', label: 'Stream-Timeout', badgeClass: 'is-timeout' };
  return { icon: '🔇', label: 'Chat-Mute', badgeClass: 'is-mute' };
}

function formatDateTime(isoStr) {
  if (!isoStr) return '-';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function getFilteredEntries() {
  const q = currentSearchQuery.trim().toLowerCase();
  const nowMs = Date.now();
  const list = dbEntries.filter((entry) => {
    const type = String(entry.action_type || '').toLowerCase();
    if (currentTypeFilter !== 'all' && type !== currentTypeFilter) return false;
    const effState = getEffectiveEntryState(entry, nowMs);
    if (currentStatusFilter === 'active' && effState !== 'active') return false;
    if (currentStatusFilter === 'ended' && effState === 'active') return false;
    if (!q) return true;
    const haystack = [
      entry.target_email,
      entry.target_email ? `@${String(entry.target_email).split('@')[0]}` : '',
      entry.moderator_email,
      entry.reason,
      entry.case_number,
      entry.revoke_reason,
      type
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });

  list.sort((a, b) => {
    if (currentSortOrder === 'oldest') return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    if (currentSortOrder === 'user_asc') return String(a.target_email || '').localeCompare(String(b.target_email || ''), 'de');
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });
  return list;
}

function getFilteredAppeals() {
  const q = currentSearchQuery.trim().toLowerCase();
  const list = appealEntries.filter((appeal) => {
    if (currentAppealStatusFilter !== 'all' && appeal.status !== currentAppealStatusFilter) return false;
    if (!q) return true;
    const haystack = [
      appeal.appellant_email,
      appeal.appellant_email ? `@${String(appeal.appellant_email).split('@')[0]}` : '',
      appeal.case_number,
      appeal.message,
      appeal.decision_note,
      appeal.status
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });

  list.sort((a, b) => {
    if (currentSortOrder === 'oldest') return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
    if (currentSortOrder === 'user_asc') return String(a.appellant_email || '').localeCompare(String(b.appellant_email || ''), 'de');
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });
  return list;
}

function ensureModerationDbModalInDom() {
  let overlay = document.getElementById('streamer-moderation-db-modal');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'streamer-moderation-db-modal';
  overlay.className = 'moddb-modal-overlay hidden';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'moddb-modal-title');
  overlay.innerHTML = `
    <div class="container-box moddb-modal-shell">
      <div class="moddb-modal-header">
        <div>
          <h3 id="moddb-modal-title" class="moddb-modal-title">${escapeHtml(getModDbLabel('modDbModalTitle', '🛡️ Streamer Moderations-Datenbank'))}</h3>
          <p id="moddb-modal-subtitle" class="moddb-modal-subtitle">${escapeHtml(getModDbLabel('modDbModalSubtitle', 'Durchsuchbare Übersicht aller Mutes, Timeouts & Bans in deinen Streams inkl. Begründungen.'))}</p>
        </div>
        <div class="moddb-header-actions">
          <button type="button" class="btn btn-secondary btn-sm" onclick="refreshStreamerModerationDb()" title="${escapeAttr(getModDbLabel('modDbRefresh', '🔄 Aktualisieren'))}">${escapeHtml(getModDbLabel('modDbRefresh', '🔄 Aktualisieren'))}</button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="exportStreamerModerationCsv()" title="${escapeAttr(getModDbLabel('modDbExportCsv', '📥 CSV-Export'))}">${escapeHtml(getModDbLabel('modDbExportCsv', '📥 CSV-Export'))}</button>
          <button type="button" class="moddb-close-btn" onclick="closeStreamerModerationDbModal()" aria-label="Datenbank schließen">✕</button>
        </div>
      </div>

      <div id="moddb-main-tabs" class="moddb-main-tabs" role="tablist">
        <button type="button" role="tab" class="cat-pill active" data-moddb-tab="sanctions" onclick="setStreamerModDbTab('sanctions')">${escapeHtml(getModDbLabel('unbanAppealTabSanctions', '🛡️ Strafen'))}</button>
        <button type="button" role="tab" class="cat-pill" data-moddb-tab="appeals" onclick="setStreamerModDbTab('appeals')">${escapeHtml(getModDbLabel('unbanAppealTabAppeals', '🙏 Entbannungsanträge'))}</button>
      </div>

      <div id="moddb-kpi-grid" class="moddb-kpi-grid"></div>

      <div class="moddb-controls-bar">
        <input type="search" id="moddb-search-input" aria-label="Moderationsdatenbank durchsuchen" placeholder="${escapeAttr(getModDbLabel('modDbSearchPlaceholder', '🔍 Nach Grund, @User, E-Mail, Moderator oder Fall-Nr. suchen...'))}" oninput="setStreamerModDbSearch(this.value)">
        <div class="moddb-filter-row">
          <div id="moddb-type-pills" class="category-group moddb-type-pills">
            <button type="button" class="cat-pill active" data-moddb-type="all" onclick="setStreamerModDbTypeFilter('all')">${escapeHtml(getModDbLabel('modDbFilterAll', 'Alle'))}</button>
            <button type="button" class="cat-pill" data-moddb-type="ban" onclick="setStreamerModDbTypeFilter('ban')">${escapeHtml(getModDbLabel('modDbFilterBans', '🚫 Bans'))}</button>
            <button type="button" class="cat-pill" data-moddb-type="mute" onclick="setStreamerModDbTypeFilter('mute')">${escapeHtml(getModDbLabel('modDbFilterMutes', '🔇 Mutes'))}</button>
            <button type="button" class="cat-pill" data-moddb-type="timeout" onclick="setStreamerModDbTypeFilter('timeout')">${escapeHtml(getModDbLabel('modDbFilterTimeouts', '⏳ Timeouts'))}</button>
          </div>
          <div id="moddb-appeal-pills" class="category-group moddb-type-pills hidden">
            <button type="button" class="cat-pill active" data-appeal-status="all" onclick="setStreamerAppealStatusFilter('all')">${escapeHtml(getModDbLabel('modDbFilterAll', 'Alle'))}</button>
            <button type="button" class="cat-pill" data-appeal-status="pending" onclick="setStreamerAppealStatusFilter('pending')">${escapeHtml(getModDbLabel('unbanAppealStatusPending', '⏳ Offen'))}</button>
            <button type="button" class="cat-pill" data-appeal-status="approved" onclick="setStreamerAppealStatusFilter('approved')">${escapeHtml(getModDbLabel('unbanAppealStatusApproved', '✅ Genehmigt'))}</button>
            <button type="button" class="cat-pill" data-appeal-status="rejected" onclick="setStreamerAppealStatusFilter('rejected')">${escapeHtml(getModDbLabel('unbanAppealStatusRejected', '❌ Abgelehnt'))}</button>
          </div>
          <div class="moddb-select-pair">
            <select id="moddb-status-select" aria-label="Status filtern" onchange="setStreamerModDbStatusFilter(this.value)">
              <option value="all">${escapeHtml(getModDbLabel('modDbStatusAll', 'Alle Status'))}</option>
              <option value="active">${escapeHtml(getModDbLabel('modDbStatusActive', 'Aktiv'))}</option>
              <option value="ended">${escapeHtml(getModDbLabel('modDbStatusEnded', 'Abgelaufen / Aufgehoben'))}</option>
            </select>
            <select id="moddb-sort-select" aria-label="Sortierung wählen" onchange="setStreamerModDbSort(this.value)">
              <option value="newest">${escapeHtml(getModDbLabel('modDbSortNewest', 'Neueste zuerst'))}</option>
              <option value="oldest">${escapeHtml(getModDbLabel('modDbSortOldest', 'Älteste zuerst'))}</option>
              <option value="user_asc">${escapeHtml(getModDbLabel('modDbSortUser', 'Benutzer (A–Z)'))}</option>
            </select>
          </div>
        </div>
      </div>

      <div id="moddb-offline-note" class="hidden moddb-offline-note"></div>
      <div id="moddb-list-container" class="moddb-list-container" aria-live="polite"></div>
    </div>
  `;

  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeStreamerModerationDbModal(); });
  document.body.appendChild(overlay);
  return overlay;
}

function renderModDbKpis() {
  const kpiEl = document.getElementById('moddb-kpi-grid');
  if (!kpiEl) return;
  const nowMs = Date.now();
  const total = dbEntries.length;
  const activeBans = dbEntries.filter((e) => e.action_type === 'ban' && getEffectiveEntryState(e, nowMs) === 'active').length;
  const activeMutesTimeouts = dbEntries.filter((e) => (e.action_type === 'mute' || e.action_type === 'timeout') && getEffectiveEntryState(e, nowMs) === 'active').length;
  const sentMails = dbEntries.filter((e) => mailStatusByCase.get(String(e.case_number || ''))?.delivery_status === 'sent').length;
  const pendingAppeals = appealEntries.filter((a) => a.status === 'pending').length;

  kpiEl.innerHTML = `
    <div class="moddb-kpi-card"><span class="moddb-kpi-label">Einträge gesamt</span><strong class="moddb-kpi-value">${total}</strong></div>
    <div class="moddb-kpi-card"><span class="moddb-kpi-label">Aktive Bans</span><strong class="moddb-kpi-value is-danger">${activeBans}</strong></div>
    <div class="moddb-kpi-card"><span class="moddb-kpi-label">Aktive Mutes / Timeouts</span><strong class="moddb-kpi-value is-warn">${activeMutesTimeouts}</strong></div>
    <div class="moddb-kpi-card"><span class="moddb-kpi-label">E-Mails zugestellt</span><strong class="moddb-kpi-value is-success">${sentMails}</strong></div>
    <div class="moddb-kpi-card moddb-kpi-clickable" onclick="setStreamerModDbTab('appeals')"><span class="moddb-kpi-label">Offene Anträge</span><strong class="moddb-kpi-value is-appeal">${pendingAppeals}</strong></div>
  `;
}

function updateMainTabsAndControls() {
  const pendingAppeals = appealEntries.filter((a) => a.status === 'pending').length;
  document.querySelectorAll('#moddb-main-tabs button[data-moddb-tab]').forEach((btn) => {
    const tab = btn.getAttribute('data-moddb-tab');
    const isAct = tab === activeDbTab;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    if (tab === 'sanctions') {
      btn.textContent = `${getModDbLabel('unbanAppealTabSanctions', '🛡️ Strafen')} (${dbEntries.length})`;
    } else {
      const base = getModDbLabel('unbanAppealTabAppeals', '🙏 Entbannungsanträge');
      btn.innerHTML = `${escapeHtml(base)} (${appealEntries.length})${pendingAppeals > 0 ? ` <span class="moddb-pending-dot">${pendingAppeals}</span>` : ''}`;
    }
  });

  const isAppeals = activeDbTab === 'appeals';
  document.getElementById('moddb-type-pills')?.classList.toggle('hidden', isAppeals);
  document.getElementById('moddb-appeal-pills')?.classList.toggle('hidden', !isAppeals);
  document.getElementById('moddb-status-select')?.classList.toggle('hidden', isAppeals);
}

function updateTypeFilterButtons() {
  const counts = {
    all: dbEntries.length,
    ban: dbEntries.filter((e) => e.action_type === 'ban').length,
    mute: dbEntries.filter((e) => e.action_type === 'mute').length,
    timeout: dbEntries.filter((e) => e.action_type === 'timeout').length
  };
  const labelMap = {
    all: `${getModDbLabel('modDbFilterAll', 'Alle')} (${counts.all})`,
    ban: `${getModDbLabel('modDbFilterBans', '🚫 Bans')} (${counts.ban})`,
    mute: `${getModDbLabel('modDbFilterMutes', '🔇 Mutes')} (${counts.mute})`,
    timeout: `${getModDbLabel('modDbFilterTimeouts', '⏳ Timeouts')} (${counts.timeout})`
  };
  document.querySelectorAll('#moddb-type-pills button[data-moddb-type]').forEach((btn) => {
    const t = btn.getAttribute('data-moddb-type') || 'all';
    btn.classList.toggle('active', t === currentTypeFilter);
    btn.textContent = labelMap[t] || t;
  });

  const appCounts = {
    all: appealEntries.length,
    pending: appealEntries.filter((a) => a.status === 'pending').length,
    approved: appealEntries.filter((a) => a.status === 'approved').length,
    rejected: appealEntries.filter((a) => a.status === 'rejected').length
  };
  const appLabelMap = {
    all: `${getModDbLabel('modDbFilterAll', 'Alle')} (${appCounts.all})`,
    pending: `${getModDbLabel('unbanAppealStatusPending', '⏳ Offen')} (${appCounts.pending})`,
    approved: `${getModDbLabel('unbanAppealStatusApproved', '✅ Genehmigt')} (${appCounts.approved})`,
    rejected: `${getModDbLabel('unbanAppealStatusRejected', '❌ Abgelehnt')} (${appCounts.rejected})`
  };
  document.querySelectorAll('#moddb-appeal-pills button[data-appeal-status]').forEach((btn) => {
    const s = btn.getAttribute('data-appeal-status') || 'all';
    btn.classList.toggle('active', s === currentAppealStatusFilter);
    btn.textContent = appLabelMap[s] || s;
  });
}

function renderAppealsList(container) {
  const filtered = getFilteredAppeals();
  if (filtered.length === 0) {
    container.innerHTML = `<div class="moddb-empty-state">${escapeHtml(getModDbLabel('unbanAppealEmpty', 'Keine Entbannungsanträge vorhanden.'))}</div>`;
    return;
  }

  container.innerHTML = '';
  filtered.forEach((appeal) => {
    const appEmail = String(appeal.appellant_email || '').trim();
    const appShort = appEmail.includes('@') ? `@${appEmail.split('@')[0]}` : appEmail || 'Unbekannt';
    const caseNo = String(appeal.case_number || '-');
    const linkedSanction = dbEntries.find((e) =>
      (appeal.sanction_id && String(e.id || '') === String(appeal.sanction_id)) ||
      String(e.case_number || '').toUpperCase() === caseNo.toUpperCase()
    );

    const statusBadge = appeal.status === 'approved'
      ? `<span class="moddb-status-pill is-revoked">${escapeHtml(getModDbLabel('unbanAppealStatusApproved', '✅ Genehmigt'))}</span>`
      : appeal.status === 'rejected'
        ? `<span class="moddb-status-pill is-rejected">${escapeHtml(getModDbLabel('unbanAppealStatusRejected', '❌ Abgelehnt'))}</span>`
        : `<span class="moddb-status-pill is-pending">${escapeHtml(getModDbLabel('unbanAppealStatusPending', '⏳ Offen'))}</span>`;

    const card = document.createElement('article');
    card.className = `moddb-card ${appeal.status !== 'pending' ? 'is-inactive' : ''}`;
    card.innerHTML = `
      <div class="moddb-card-top">
        <div class="moddb-card-badges">
          <span class="moddb-action-badge is-appeal">🙏 Entbannungsantrag</span>
          ${statusBadge}
        </div>
        <span class="moddb-date-label">${escapeHtml(formatDateTime(appeal.created_at))}</span>
      </div>

      <div class="moddb-card-parties">
        <div class="moddb-target-row">
          <span class="moddb-meta-label">Antragsteller:</span>
          <button type="button" class="moddb-user-btn" onclick="if(window.openPublicProfile) window.openPublicProfile('${escapeAttr(appEmail)}');">${highlightMatch(appShort, currentSearchQuery)} <span class="moddb-email-sub">(${highlightMatch(appEmail, currentSearchQuery)})</span></button>
        </div>
        <div class="moddb-mod-row">
          <button type="button" class="moddb-case-btn" onclick="copyModDbCaseNumber('${escapeAttr(caseNo)}', this)" title="Fallnummer kopieren">📋 ${highlightMatch(caseNo, currentSearchQuery)}</button>
        </div>
      </div>

      ${linkedSanction ? `<div class="appeal-ban-context">Ursprünglicher Banngrund: <strong>${highlightMatch(linkedSanction.reason || '-', currentSearchQuery)}</strong> (${escapeHtml(formatSanctionDurationText(linkedSanction))})</div>` : ''}

      <div class="moddb-reason-box">
        <div class="moddb-reason-label">Nachricht des Zuschauers</div>
        <div class="moddb-reason-text">${highlightMatch(appeal.message || '', currentSearchQuery)}</div>
      </div>

      ${appeal.decision_note || appeal.reviewed_at ? `
        <div class="moddb-revoke-info">
          ${appeal.status === 'approved' ? '✅ Genehmigt' : '❌ Abgelehnt'} am ${escapeHtml(formatDateTime(appeal.reviewed_at))}${appeal.decision_note ? ` • Notiz: ${highlightMatch(appeal.decision_note, currentSearchQuery)}` : ''}
        </div>
      ` : ''}

      ${appeal.status === 'pending' ? `
        <div class="moddb-card-footer appeal-decision-footer">
          <button type="button" class="btn btn-sm moddb-approve-btn" onclick="handleStreamerAppealDecision('${escapeAttr(String(appeal.id))}','approved')">${escapeHtml(getModDbLabel('unbanAppealApproveBtn', '✅ Annehmen & Entbannen'))}</button>
          <button type="button" class="btn btn-secondary btn-sm moddb-reject-btn" onclick="handleStreamerAppealDecision('${escapeAttr(String(appeal.id))}','rejected')">${escapeHtml(getModDbLabel('unbanAppealRejectBtn', '❌ Ablehnen'))}</button>
        </div>
      ` : ''}
    `;
    container.appendChild(card);
  });
}

function renderModerationDbList() {
  const container = document.getElementById('moddb-list-container');
  if (!container) return;
  renderModDbKpis();
  updateMainTabsAndControls();
  updateTypeFilterButtons();

  if (activeDbTab === 'appeals') {
    renderAppealsList(container);
    return;
  }

  const filtered = getFilteredEntries();
  if (filtered.length === 0) {
    container.innerHTML = `<div class="moddb-empty-state">${escapeHtml(getModDbLabel('modDbEmpty', 'Keine passenden Mute-, Timeout- oder Bann-Einträge gefunden.'))}</div>`;
    return;
  }

  const nowMs = Date.now();
  container.innerHTML = '';

  filtered.forEach((entry) => {
    const meta = getActionMeta(entry.action_type);
    const effState = getEffectiveEntryState(entry, nowMs);
    const targetEmail = String(entry.target_email || '').trim();
    const targetShort = targetEmail.includes('@') ? `@${targetEmail.split('@')[0]}` : targetEmail || 'Unbekannt';
    const modEmail = String(entry.moderator_email || '').trim();
    const modShort = modEmail.includes('@') ? `@${modEmail.split('@')[0]}` : modEmail || '-';
    const isByHost = modEmail && entry.host_email && modEmail.toLowerCase() === String(entry.host_email).toLowerCase();
    const caseNo = String(entry.case_number || entry.id || '-');
    const durationText = formatSanctionDurationText(entry);
    const expiryText = formatSanctionExpiryDate(entry);
    const remainingText = effState === 'active' && !entry.is_permanent && entry.expires_at ? ` • Noch ${formatRemainingTimeoutLabel(entry.expires_at)}` : '';
    const mailLog = mailStatusByCase.get(caseNo);
    const mailBadgeHtml = mailLog
      ? (mailLog.delivery_status === 'sent'
        ? `<span class="campus-badge success" title="Zugestellt an ${escapeAttr(mailLog.recipient_email || '')}">📧 E-Mail gesendet</span>`
        : `<span class="campus-badge warning" title="${escapeAttr(mailLog.error_message || 'In Warteschlange')}">📧 In Queue</span>`)
      : '';

    const statusPillHtml = effState === 'active'
      ? `<span class="moddb-status-pill is-active">● Aktiv${escapeHtml(remainingText)}</span>`
      : effState === 'revoked'
        ? `<span class="moddb-status-pill is-revoked">🔓 Aufgehoben</span>`
        : `<span class="moddb-status-pill is-expired">⏹️ Abgelaufen</span>`;

    const card = document.createElement('article');
    card.className = `moddb-card ${effState !== 'active' ? 'is-inactive' : ''}`;
    card.innerHTML = `
      <div class="moddb-card-top">
        <div class="moddb-card-badges">
          <span class="moddb-action-badge ${meta.badgeClass}">${meta.icon} ${escapeHtml(meta.label)}</span>
          ${statusPillHtml}
          ${mailBadgeHtml}
        </div>
        <span class="moddb-date-label">${escapeHtml(formatDateTime(entry.created_at))}</span>
      </div>

      <div class="moddb-card-parties">
        <div class="moddb-target-row">
          <span class="moddb-meta-label">Zuschauer:</span>
          <button type="button" class="moddb-user-btn" onclick="if(window.openPublicProfile) window.openPublicProfile('${escapeAttr(targetEmail)}');">${highlightMatch(targetShort, currentSearchQuery)} <span class="moddb-email-sub">(${highlightMatch(targetEmail, currentSearchQuery)})</span></button>
        </div>
        <div class="moddb-mod-row">
          <span class="moddb-meta-label">Ausgeführt von:</span>
          <strong>${highlightMatch(modShort, currentSearchQuery)}</strong>
          <span class="campus-badge">${isByHost ? '👑 Host' : '🛡️ Mod'}</span>
        </div>
      </div>

      <div class="moddb-reason-box">
        <div class="moddb-reason-label">Begründung</div>
        <div class="moddb-reason-text">${highlightMatch(entry.reason || 'Keine Begründung hinterlegt', currentSearchQuery)}</div>
      </div>

      ${effState === 'revoked' ? `
        <div class="moddb-revoke-info">
          🔓 Aufgehoben am ${escapeHtml(formatDateTime(entry.revoked_at))} von <strong>${escapeHtml(entry.revoked_by || entry.host_email || '-')}</strong>${entry.revoke_reason ? ` • Grund: ${highlightMatch(entry.revoke_reason, currentSearchQuery)}` : ''}
        </div>
      ` : ''}

      <div class="moddb-card-footer">
        <div class="moddb-footer-meta">
          <span>⏱️ ${escapeHtml(durationText)}</span>
          <span>📅 Ablauf: ${escapeHtml(expiryText)}</span>
          <button type="button" class="moddb-case-btn" onclick="copyModDbCaseNumber('${escapeAttr(caseNo)}', this)" title="Fallnummer kopieren">📋 ${highlightMatch(caseNo, currentSearchQuery)}</button>
        </div>
        ${effState === 'active' ? `<button type="button" class="btn btn-secondary btn-sm moddb-revoke-btn" onclick="revokeStreamerSanction('${escapeAttr(String(entry.id || ''))}','${escapeAttr(caseNo)}')">${escapeHtml(getModDbLabel('modDbRevokeBtn', '🔓 Strafe aufheben'))}</button>` : ''}
      </div>
    `;
    container.appendChild(card);
  });
}

export async function refreshStreamerModerationDb() {
  const container = document.getElementById('moddb-list-container');
  const offlineNote = document.getElementById('moddb-offline-note');
  const hostEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!hostEmail) return;

  if (container && dbEntries.length === 0 && appealEntries.length === 0) {
    container.innerHTML = '<div class="moddb-empty-state">Lade Moderations-Datenbank... ⏳</div>';
  }

  const cachedEntries = readLocalModDbCache(hostEmail);
  dbEntries = cachedEntries;

  if (!canUseNetwork()) {
    renderOfflineBanner(true);
    if (offlineNote) {
      offlineNote.textContent = '📡 Offline-Modus: Es werden lokal zwischengespeicherte Strafen & Entbannungsanträge angezeigt.';
      offlineNote.classList.remove('hidden');
    }
    const [localMails, cachedAppeals] = await Promise.all([
      getStreamerModerationEmailLogs(hostEmail, 200),
      fetchStreamerUnbanAppeals(hostEmail)
    ]);
    mailStatusByCase = new Map();
    localMails.forEach((m) => { if (m?.case_number) mailStatusByCase.set(String(m.case_number), m); });
    appealEntries = cachedAppeals || [];
    renderModerationDbList();
    return;
  }

  if (offlineNote) offlineNote.classList.add('hidden');

  try {
    const [{ data, error }, mailLogs, appeals] = await Promise.all([
      _supabase.from('live_stream_moderations').select('*').ilike('host_email', hostEmail).order('created_at', { ascending: false }).limit(500),
      getStreamerModerationEmailLogs(hostEmail, 300),
      fetchStreamerUnbanAppeals(hostEmail)
    ]);

    mailStatusByCase = new Map();
    (mailLogs || []).forEach((m) => { if (m?.case_number) mailStatusByCase.set(String(m.case_number), m); });
    appealEntries = Array.isArray(appeals) ? appeals : [];

    if (error) {
      if (isNetworkError(error)) renderOfflineBanner(true);
      renderModerationDbList();
      return;
    }

    const merged = new Map();
    cachedEntries.forEach((c) => { if (c?.id || c?.case_number) merged.set(String(c.id || c.case_number), c); });
    (data || []).forEach((row) => { if (row?.id || row?.case_number) merged.set(String(row.id || row.case_number), row); });

    dbEntries = Array.from(merged.values());
    writeLocalModDbCache(hostEmail, dbEntries);
    renderModerationDbList();
  } catch (err) {
    if (isNetworkError(err)) renderOfflineBanner(true);
    renderModerationDbList();
  }
}

export async function openStreamerModerationDbModal(initialTab = 'sanctions') {
  if (!state.currentUserEmail) {
    alert('Bitte logge dich zuerst ein, um deine Streamer-Moderationsdatenbank zu öffnen.');
    return;
  }
  activeDbTab = initialTab === 'appeals' ? 'appeals' : 'sanctions';
  const modal = ensureModerationDbModalInDom();
  lastFocusedBeforeDbModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  modal.classList.remove('hidden');

  const searchInput = document.getElementById('moddb-search-input');
  if (searchInput) searchInput.value = currentSearchQuery;
  await refreshStreamerModerationDb();
  requestAnimationFrame(() => searchInput?.focus());
}

export function closeStreamerModerationDbModal() {
  document.getElementById('streamer-moderation-db-modal')?.classList.add('hidden');
  if (lastFocusedBeforeDbModal && lastFocusedBeforeDbModal.isConnected) lastFocusedBeforeDbModal.focus();
  lastFocusedBeforeDbModal = null;
}

export function setStreamerModDbTab(tab) {
  activeDbTab = tab === 'appeals' ? 'appeals' : 'sanctions';
  renderModerationDbList();
}

export function setStreamerModDbSearch(query) {
  currentSearchQuery = String(query || '');
  renderModerationDbList();
}

export function setStreamerModDbTypeFilter(type) {
  currentTypeFilter = ['all', 'ban', 'mute', 'timeout'].includes(type) ? type : 'all';
  renderModerationDbList();
}

export function setStreamerModDbStatusFilter(status) {
  currentStatusFilter = ['all', 'active', 'ended'].includes(status) ? status : 'all';
  renderModerationDbList();
}

export function setStreamerAppealStatusFilter(status) {
  currentAppealStatusFilter = ['all', 'pending', 'approved', 'rejected'].includes(status) ? status : 'all';
  renderModerationDbList();
}

export function setStreamerModDbSort(sortOrder) {
  currentSortOrder = ['newest', 'oldest', 'user_asc'].includes(sortOrder) ? sortOrder : 'newest';
  renderModerationDbList();
}

export async function copyModDbCaseNumber(caseNumber, btnEl = null) {
  if (!caseNumber) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(caseNumber);
      if (btnEl) {
        const orig = btnEl.innerHTML;
        btnEl.textContent = '✓ Kopiert';
        setTimeout(() => { btnEl.innerHTML = orig; }, 1600);
      }
    }
  } catch (_e) {}
}

export async function handleStreamerAppealDecision(appealId, decision) {
  const appeal = appealEntries.find((a) => String(a.id) === String(appealId));
  if (!appeal) return;
  const label = decision === 'approved'
    ? `Entbannungsantrag (${appeal.case_number}) annehmen und Zuschauer entbannen?\nOptionale Antwort an den Zuschauer:`
    : `Entbannungsantrag (${appeal.case_number}) ablehnen?\nOptionale Begründung für den Zuschauer:`;
  const note = prompt(label, decision === 'approved' ? 'Bann aufgehoben – bitte halte dich an die Regeln.' : '');
  if (note === null) return;
  const ok = await decideStreamerUnbanAppeal(appeal, decision, note);
  if (ok) await refreshStreamerModerationDb();
}

export async function revokeStreamerSanction(entryId, caseNumber) {
  const hostEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!hostEmail) return;
  const targetEntry = dbEntries.find((e) => String(e.id || '') === String(entryId) || String(e.case_number || '') === String(caseNumber));
  if (!targetEntry) return;

  const reasonInput = prompt(`Strafe (${caseNumber}) vorzeitig aufheben?\nOptionalen Aufhebungsgrund eingeben:`, 'Vom Streamer aufgehoben');
  if (reasonInput === null) return;
  const cleanReason = String(reasonInput || '').trim() || 'Vom Streamer aufgehoben';
  if (!validateInputOrAlert(cleanReason)) return;

  const nowIso = new Date().toISOString();
  targetEntry.status = 'revoked';
  targetEntry.revoked_by = hostEmail;
  targetEntry.revoked_at = nowIso;
  targetEntry.revoke_reason = cleanReason;
  writeLocalModDbCache(hostEmail, dbEntries);

  try {
    const rawLocal = localStorage.getItem(LOCAL_TIMEOUTS_KEY);
    if (rawLocal) {
      const list = JSON.parse(rawLocal);
      if (Array.isArray(list)) {
        const updatedLocal = list.filter((item) => String(item.case_number || '') !== String(caseNumber) && String(item.id || '') !== String(entryId));
        localStorage.setItem(LOCAL_TIMEOUTS_KEY, JSON.stringify(updatedLocal));
      }
    }
  } catch (_e) {}

  if (canUseNetwork()) {
    try {
      const patch = { status: 'revoked', revoked_by: hostEmail, revoked_at: nowIso, revoke_reason: cleanReason };
      let res = await _supabase.from('live_stream_moderations').update(patch).eq('id', entryId);
      if (res.error && /revoked_by|revoked_at|revoke_reason/i.test(res.error.message || '')) {
        res = await _supabase.from('live_stream_moderations').update({ status: 'revoked' }).eq('id', entryId);
      }
      if (res.error && isNetworkError(res.error)) renderOfflineBanner(true);
    } catch (_err) {}
  }

  renderModerationDbList();
}

export function exportStreamerModerationCsv() {
  const csvCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  if (activeDbTab === 'appeals') {
    const appeals = getFilteredAppeals();
    if (!appeals.length) { alert('Keine Entbannungsanträge zum Exportieren vorhanden.'); return; }
    const headers = ['Fallnummer', 'Status', 'Antragsteller', 'Nachricht', 'Eingereicht am', 'Geprüft am', 'Entscheidungsnotiz'];
    const lines = [headers.map(csvCell).join(';')];
    appeals.forEach((a) => lines.push([a.case_number || '', a.status || '', a.appellant_email || '', a.message || '', formatDateTime(a.created_at), formatDateTime(a.reviewed_at), a.decision_note || ''].map(csvCell).join(';')));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const aEl = document.createElement('a');
    aEl.href = url;
    aEl.download = `pure-logic-entbannungsantraege-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(aEl);
    aEl.click();
    aEl.remove();
    URL.revokeObjectURL(url);
    return;
  }

  const rows = getFilteredEntries();
  if (rows.length === 0) { alert('Keine Einträge zum Exportieren vorhanden.'); return; }
  const headers = ['Fallnummer', 'Aktion', 'Status', 'Zuschauer', 'Moderator', 'Grund', 'Dauer', 'Erstellt am', 'Ablauf', 'Aufgehoben von', 'Aufhebungsgrund', 'E-Mail Status'];
  const nowMs = Date.now();
  const lines = [headers.map(csvCell).join(';')];

  rows.forEach((e) => {
    const effState = getEffectiveEntryState(e, nowMs);
    const statusText = effState === 'active' ? 'Aktiv' : effState === 'revoked' ? 'Aufgehoben' : 'Abgelaufen';
    const mailLog = mailStatusByCase.get(String(e.case_number || ''));
    lines.push([
      e.case_number || e.id || '', getActionMeta(e.action_type).label, statusText, e.target_email || '',
      e.moderator_email || '', e.reason || '', formatSanctionDurationText(e), formatDateTime(e.created_at),
      formatSanctionExpiryDate(e), e.revoked_by || '', e.revoke_reason || '', mailLog?.delivery_status || '-'
    ].map(csvCell).join(';'));
  });

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pure-logic-streamer-strafen-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

window.openStreamerModerationDbModal = openStreamerModerationDbModal;
window.closeStreamerModerationDbModal = closeStreamerModerationDbModal;
window.refreshStreamerModerationDb = refreshStreamerModerationDb;
window.setStreamerModDbTab = setStreamerModDbTab;
window.setStreamerModDbSearch = setStreamerModDbSearch;
window.setStreamerModDbTypeFilter = setStreamerModDbTypeFilter;
window.setStreamerModDbStatusFilter = setStreamerModDbStatusFilter;
window.setStreamerAppealStatusFilter = setStreamerAppealStatusFilter;
window.setStreamerModDbSort = setStreamerModDbSort;
window.copyModDbCaseNumber = copyModDbCaseNumber;
window.handleStreamerAppealDecision = handleStreamerAppealDecision;
window.revokeStreamerSanction = revokeStreamerSanction;
window.exportStreamerModerationCsv = exportStreamerModerationCsv;