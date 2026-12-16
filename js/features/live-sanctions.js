// js/features/live-sanctions.js • Timeout-, Mute- & Bann-Modals, Fallnummern, Sanktions-Checks & Chat-Mute-UI (inkl. Punkt 62)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { isStreamModerator, canModerateStream } from './live-moderation.js';
import { notifyStreamerOfModerationAction } from './live-moderation-mail.js';
import { getModDbLabel } from './live-moderation-i18n.js';

const LOCAL_TIMEOUTS_KEY = 'pure_logic_stream_timeouts_v1';
const ALLOWED_TIMEOUT_DURATIONS = [10, 30, 60];
const ALLOWED_MUTE_DURATIONS = [10, 30, 60];
const ALLOWED_BAN_OPTIONS = ['1', '3', '6', 'permanent'];

let sanctionCountdownInterval = null;
let chatMuteCountdownInterval = null;
let activeChatMuteRecord = null;
let streamModerationChannel = null;
let isHandlingTimeoutRemoval = false;
let selectedTimeoutDurationMinutes = 10;
let selectedMuteDurationMinutes = 10;
let selectedBanOption = '1';

let sanctionContext = {
  streamId: null,
  hostEmail: '',
  streamTitle: '',
  participants: [],
  onUserActivity: null,
  onSendSignal: null,
  onCloseFullscreen: null
};

function canPollNetwork() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isCurrentUserHost() {
  return Boolean(
    state.currentUserEmail &&
    sanctionContext.hostEmail &&
    state.currentUserEmail.toLowerCase() === String(sanctionContext.hostEmail).toLowerCase()
  );
}

function canCurrentUserModerate() {
  return canModerateStream(state.currentUserEmail, sanctionContext.hostEmail);
}

function triggerUserActivity() {
  if (typeof sanctionContext.onUserActivity === 'function') sanctionContext.onUserActivity();
}

function formatMailFeedbackNotice(mailResult) {
  if (!mailResult || !mailResult.recipientEmail) return '';
  if (mailResult.sent) return `\n📧 E-Mail-Benachrichtigung an Streamer (${mailResult.recipientEmail}) gesendet.`;
  if (mailResult.queuedOffline) return `\n📧 E-Mail an Streamer (${mailResult.recipientEmail}) offline vorgemerkt.`;
  return `\n📧 E-Mail-Benachrichtigung für Streamer (${mailResult.recipientEmail}) im Versandprotokoll eingereiht.`;
}

export function setLiveSanctionsContext(ctx = {}) {
  sanctionContext = { ...sanctionContext, ...ctx };
}

export function resetLiveSanctionsContext() {
  unsubscribeFromStreamModerations();
  clearViewerChatMuteUi();
  closeTimeoutModal();
  closeMuteModal();
  closeBanModal();
  sanctionContext = {
    streamId: null,
    hostEmail: '',
    streamTitle: '',
    participants: [],
    onUserActivity: null,
    onSendSignal: null,
    onCloseFullscreen: null
  };
}

export function getActiveChatMuteRecord() {
  return activeChatMuteRecord;
}

export function syncViewerChatMuteBannerIfActive() {
  if (activeChatMuteRecord && isSanctionCurrentlyActive(activeChatMuteRecord, Date.now())) {
    applyViewerChatMuteUi(activeChatMuteRecord);
  }
}

export function generateModerationCaseNumber(prefix = 'CASE') {
  const now = new Date();
  return `${prefix}-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

export function addMonthsToDate(startDate, monthsCount) {
  const d = new Date(startDate.getTime());
  d.setMonth(d.getMonth() + Number(monthsCount || 1));
  return d;
}

export function isSanctionCurrentlyActive(entry, nowMs = Date.now()) {
  if (!entry || entry.status === 'revoked' || entry.status === 'expired') return false;
  if (entry.action_type === 'ban' && entry.is_permanent) return true;
  if (!entry.expires_at) return false;
  const expMs = new Date(entry.expires_at).getTime();
  return Number.isFinite(expMs) && expMs > nowMs;
}

export function readLocalStreamTimeouts() {
  try {
    const raw = localStorage.getItem(LOCAL_TIMEOUTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    const nowMs = Date.now();
    const active = Array.isArray(parsed) ? parsed.filter((e) => isSanctionCurrentlyActive(e, nowMs)) : [];
    if (Array.isArray(parsed) && active.length !== parsed.length) {
      localStorage.setItem(LOCAL_TIMEOUTS_KEY, JSON.stringify(active));
    }
    return active;
  } catch (_e) {
    return [];
  }
}

export function writeLocalStreamTimeout(record) {
  if (!record) return;
  try {
    const current = readLocalStreamTimeouts();
    const filtered = current.filter((item) => !(
      String(item.target_email || '').toLowerCase() === String(record.target_email || '').toLowerCase() &&
      String(item.action_type || 'timeout') === String(record.action_type || 'timeout') &&
      (String(item.stream_id || '') === String(record.stream_id || '') ||
       String(item.host_email || '').toLowerCase() === String(record.host_email || '').toLowerCase())
    ));
    filtered.push(record);
    localStorage.setItem(LOCAL_TIMEOUTS_KEY, JSON.stringify(filtered.slice(-100)));
  } catch (_e) {}
}

function removeLocalStreamTimeout(targetEntry) {
  if (!targetEntry) return;
  try {
    const raw = localStorage.getItem(LOCAL_TIMEOUTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return;
    const idStr = String(targetEntry.id || '');
    const caseStr = String(targetEntry.case_number || '');
    const filtered = parsed.filter((item) => {
      const sameId = idStr && String(item.id || '') === idStr;
      const sameCase = caseStr && String(item.case_number || '') === caseStr;
      return !sameId && !sameCase;
    });
    localStorage.setItem(LOCAL_TIMEOUTS_KEY, JSON.stringify(filtered));
  } catch (_e) {}
}

export function formatRemainingTimeoutLabel(expiresAtIso) {
  const diffMs = Math.max(0, new Date(expiresAtIso).getTime() - Date.now());
  if (diffMs <= 0) return 'Abgelaufen';
  const totalSeconds = Math.ceil(diffMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds} Sek.`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const remSeconds = totalSeconds % 60;
  if (totalMinutes < 60) return `${totalMinutes} Min. ${String(remSeconds).padStart(2, '0')} Sek.`;
  const days = Math.floor(totalMinutes / (60 * 24));
  return days >= 1 ? `${days} ${days === 1 ? 'Tag' : 'Tage'}` : `${Math.floor(totalMinutes / 60)} Std. ${totalMinutes % 60} Min.`;
}

export function formatSanctionDurationText(record) {
  if (!record) return 'Unbekannt';
  if (record.action_type === 'ban') {
    if (record.is_permanent) return 'Permanent (dauerhaft)';
    if (record.duration_months) {
      const m = Number(record.duration_months);
      return `${m} ${m === 1 ? 'Monat' : 'Monate'}`;
    }
    return 'Stream-Bann';
  }
  return `${Number(record.duration_minutes) || 10} Minuten`;
}

export function formatSanctionExpiryDate(record) {
  if (!record || record.is_permanent) return 'Unbefristet (Permanent)';
  if (!record.expires_at) return 'Unbekannt';
  const d = new Date(record.expires_at);
  return Number.isNaN(d.getTime())
    ? 'Unbekannt'
    : d.toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function closeStreamSanctionConfirmModal() {
  if (sanctionCountdownInterval) {
    clearInterval(sanctionCountdownInterval);
    sanctionCountdownInterval = null;
  }
  const modal = document.getElementById('stream-sanction-confirm-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.remove();
  }
}

export function showStreamSanctionConfirmModal(record) {
  if (!record) return;
  closeStreamSanctionConfirmModal();
  const isBan = record.action_type === 'ban';
  const isPermanent = Boolean(isBan && record.is_permanent);
  const hostName = record.host_email ? `@${String(record.host_email).split('@')[0]}` : 'Streamer';
  const durationText = formatSanctionDurationText(record);
  const expiryDateText = formatSanctionExpiryDate(record);
  const reasonText = String(record.reason || 'Verstoß gegen die Stream-Richtlinien').trim();
  const caseNumber = String(record.case_number || 'FALL-UNBEKANNT').trim();
  const accentColor = isBan ? '#ef4444' : '#f59e0b';
  const borderColor = isBan ? 'rgba(239,68,68,0.7)' : 'rgba(245,158,11,0.7)';
  const headerGradient = isBan ? 'linear-gradient(135deg,rgba(220,38,38,0.28),rgba(127,29,29,0.35))' : 'linear-gradient(135deg,rgba(245,158,11,0.26),rgba(239,68,68,0.22))';
  const buttonGradient = isBan ? 'linear-gradient(135deg,#ef4444,#b91c1c)' : 'linear-gradient(135deg,#f59e0b,#ea580c)';
  const appealBtnLabel = getModDbLabel('unbanAppealBtn', '🙏 Entbannungsantrag stellen');

  const modal = document.createElement('div');
  modal.id = 'stream-sanction-confirm-modal';
  modal.setAttribute('role', 'alertdialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'sanction-modal-title');
  modal.setAttribute('aria-describedby', 'sanction-modal-desc');
  modal.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(5,8,16,0.94);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;overflow-y:auto;';
  modal.innerHTML = `<div style="width:100%;max-width:480px;background:#0f172a;border:2px solid ${borderColor};border-radius:22px;overflow:hidden;box-shadow:0 28px 70px rgba(0,0,0,0.9);color:#f8fafc;box-sizing:border-box;"><div style="padding:22px 22px 18px;background:${headerGradient};border-bottom:1px solid ${borderColor};text-align:center;"><div style="font-size:46px;line-height:1;margin-bottom:10px;">${isBan ? '🚫' : '⏳'}</div><h2 id="sanction-modal-title" style="margin:0 0 6px;font-size:20px;font-weight:900;color:#fff;letter-spacing:-0.3px;">${isBan ? 'Aus diesem Stream gebannt' : 'Stream-Timeout erhalten'}</h2><p id="sanction-modal-desc" style="margin:0;font-size:13px;color:#e2e8f0;line-height:1.45;">Du wurdest von <strong>${escapeHtml(hostName)}</strong> ${isBan ? 'aus diesem Live-Stream gebannt' : 'vorübergehend aus diesem Live-Stream ausgeschlossen'}.</p></div><div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px;"><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;"><div style="background:rgba(255,255,255,0.04);border:1px solid rgba(148,163,184,0.2);border-radius:12px;padding:10px 12px;"><div style="font-size:10px;font-weight:800;color:#94a3b8;text-transform:uppercase;">Dauer</div><div style="font-size:13px;font-weight:900;color:${accentColor};margin-top:3px;">${escapeHtml(durationText)}</div></div><div style="background:rgba(255,255,255,0.04);border:1px solid rgba(148,163,184,0.2);border-radius:12px;padding:10px 12px;"><div style="font-size:10px;font-weight:800;color:#94a3b8;text-transform:uppercase;">${isPermanent ? 'Status' : 'Verbleibende Zeit'}</div><div id="sanction-remaining-countdown" style="font-size:13px;font-weight:900;color:#fff;margin-top:3px;">${isPermanent ? 'Dauerhaft gesperrt' : escapeHtml(formatRemainingTimeoutLabel(record.expires_at))}</div></div></div>${!isPermanent ? `<div style="font-size:11px;color:#cbd5e1;text-align:center;">Ablaufzeitpunkt: <strong>${escapeHtml(expiryDateText)}</strong></div>` : ''}<div style="background:rgba(239,68,68,0.08);border:1px solid ${borderColor};border-radius:14px;padding:12px 14px;"><div style="font-size:10px;font-weight:900;color:${accentColor};text-transform:uppercase;letter-spacing:0.4px;margin-bottom:4px;">Begründung</div><div style="font-size:13px;color:#f8fafc;line-height:1.5;word-break:break-word;">${escapeHtml(reasonText)}</div></div><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(255,255,255,0.04);border:1px solid rgba(148,163,184,0.22);border-radius:12px;padding:9px 12px;"><div style="min-width:0;"><div style="font-size:10px;font-weight:700;color:#94a3b8;">Fallnummer</div><div style="font-size:13px;font-weight:900;color:#a5b4fc;font-family:monospace;">${escapeHtml(caseNumber)}</div></div><button type="button" id="sanction-copy-case-btn" style="background:rgba(99,102,241,0.2);border:1px solid rgba(129,140,248,0.45);color:#e0e7ff;border-radius:8px;padding:6px 10px;font-size:11px;font-weight:800;cursor:pointer;white-space:nowrap;">📋 Kopieren</button></div>${isBan ? `<div style="font-size:11px;color:#94a3b8;line-height:1.4;text-align:center;">Du kannst mithilfe deiner Fallnummer <strong>${escapeHtml(caseNumber)}</strong> direkt einen Entbannungsantrag an den Streamer stellen.</div><button type="button" id="sanction-appeal-ban-btn" style="width:100%;padding:12px 16px;border-radius:12px;border:1px solid rgba(129,140,248,0.6);background:rgba(99,102,241,0.22);color:#e0e7ff;font-size:13px;font-weight:800;cursor:pointer;">${escapeHtml(appealBtnLabel)}</button>` : ''}<button type="button" id="sanction-confirm-ok-btn" style="width:100%;margin-top:4px;padding:15px 18px;border-radius:14px;border:none;background:${buttonGradient};color:#fff;font-size:15px;font-weight:900;letter-spacing:0.3px;cursor:pointer;box-shadow:0 10px 26px rgba(0,0,0,0.45);">OK, verstanden ✓</button></div></div>`;
  modal.addEventListener('click', (e) => { if (e.target === modal) { e.stopPropagation(); document.getElementById('sanction-confirm-ok-btn')?.focus(); } });
  document.body.appendChild(modal);

  const copyBtn = document.getElementById('sanction-copy-case-btn');
  if (copyBtn) copyBtn.onclick = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(caseNumber);
        copyBtn.textContent = '✓ Kopiert';
        setTimeout(() => { copyBtn.textContent = '📋 Kopieren'; }, 1800);
      }
    } catch (_e) {}
  };
  const appealBtn = document.getElementById('sanction-appeal-ban-btn');
  if (appealBtn) appealBtn.onclick = () => {
    if (typeof window.openUnbanAppealModal === 'function') window.openUnbanAppealModal(caseNumber);
  };
  const okBtn = document.getElementById('sanction-confirm-ok-btn');
  if (okBtn) {
    okBtn.onclick = () => closeStreamSanctionConfirmModal();
    requestAnimationFrame(() => okBtn.focus());
  }
  if (!isPermanent && record.expires_at) {
    sanctionCountdownInterval = setInterval(() => {
      const cdEl = document.getElementById('sanction-remaining-countdown');
      if (!cdEl) { clearInterval(sanctionCountdownInterval); sanctionCountdownInterval = null; return; }
      const label = formatRemainingTimeoutLabel(record.expires_at);
      cdEl.textContent = label;
      if (label === 'Abgelaufen') { clearInterval(sanctionCountdownInterval); sanctionCountdownInterval = null; }
    }, 1000);
  }
}

async function resolveTargetUserEmail(rawIdentifier) {
  const cleaned = String(rawIdentifier || '').trim().toLowerCase();
  if (!cleaned) return '';
  if (cleaned.includes('@')) return cleaned;
  const handle = cleaned.replace(/^@+/, '');
  if (!handle) return '';
  if (canPollNetwork()) {
    try {
      const { data } = await _supabase.from('users').select('email').ilike('username', handle).limit(1).maybeSingle();
      if (data?.email) return String(data.email).trim().toLowerCase();
    } catch (_e) {}
  }
  for (const participantEmail of (sanctionContext.participants || [])) {
    if (String(participantEmail).toLowerCase().split('@')[0] === handle) return String(participantEmail).toLowerCase();
  }
  return handle;
}

function sortSanctionsBySeverity(list) {
  return [...list].sort((a, b) => (a.action_type !== b.action_type ? (a.action_type === 'ban' ? -1 : 1) : new Date(b.expires_at || 0).getTime() - new Date(a.expires_at || 0).getTime()));
}

export async function checkActiveStreamSanction(streamId, hostEmail, userEmail) {
  const normalizedUser = String(userEmail || '').trim().toLowerCase();
  const normalizedHost = String(hostEmail || '').trim().toLowerCase();
  const normalizedStreamId = String(streamId || '').trim();
  if (!normalizedUser) return null;
  const nowMs = Date.now();

  const matchesTargetScope = (entry) =>
    (normalizedStreamId && String(entry.stream_id || '') === normalizedStreamId) ||
    (normalizedHost && String(entry.host_email || '').toLowerCase() === normalizedHost);

  const localMatches = readLocalStreamTimeouts().filter((entry) =>
    (entry.action_type === 'timeout' || entry.action_type === 'ban') &&
    String(entry.target_email || '').toLowerCase() === normalizedUser &&
    isSanctionCurrentlyActive(entry, nowMs) &&
    matchesTargetScope(entry)
  );

  if (canPollNetwork()) {
    try {
      const { data, error } = await _supabase
        .from('live_stream_moderations')
        .select('*')
        .ilike('target_email', normalizedUser)
        .in('action_type', ['timeout', 'ban'])
        .order('created_at', { ascending: false })
        .limit(25);
      if (!error && Array.isArray(data)) {
        const inactiveIds = new Set();
        const inactiveCases = new Set();
        data.forEach((row) => {
          if (!isSanctionCurrentlyActive(row, nowMs)) {
            if (row.id) inactiveIds.add(String(row.id));
            if (row.case_number) inactiveCases.add(String(row.case_number));
            removeLocalStreamTimeout(row);
          }
        });
        const activeMatches = data.filter((row) => isSanctionCurrentlyActive(row, nowMs) && matchesTargetScope(row));
        if (activeMatches.length > 0) {
          const sorted = sortSanctionsBySeverity(activeMatches);
          writeLocalStreamTimeout(sorted[0]);
          return sorted[0];
        }
        const remainingLocal = localMatches.filter((loc) =>
          !inactiveIds.has(String(loc.id || '')) && !inactiveCases.has(String(loc.case_number || ''))
        );
        return remainingLocal.length > 0 ? sortSanctionsBySeverity(remainingLocal)[0] : null;
      }
    } catch (_e) {}
  }

  return localMatches.length > 0 ? sortSanctionsBySeverity(localMatches)[0] : null;
}

export async function checkActiveStreamTimeout(streamId, hostEmail, userEmail) {
  return checkActiveStreamSanction(streamId, hostEmail, userEmail);
}

export async function checkActiveChatMute(streamId, hostEmail, userEmail) {
  const normalizedUser = String(userEmail || '').trim().toLowerCase();
  const normalizedHost = String(hostEmail || '').trim().toLowerCase();
  const normalizedStreamId = String(streamId || '').trim();
  if (!normalizedUser) return null;
  const nowMs = Date.now();

  const matchesTargetScope = (entry) =>
    (normalizedStreamId && String(entry.stream_id || '') === normalizedStreamId) ||
    (normalizedHost && String(entry.host_email || '').toLowerCase() === normalizedHost);

  const localMatches = readLocalStreamTimeouts().filter((entry) =>
    entry.action_type === 'mute' &&
    String(entry.target_email || '').toLowerCase() === normalizedUser &&
    isSanctionCurrentlyActive(entry, nowMs) &&
    matchesTargetScope(entry)
  );

  if (canPollNetwork()) {
    try {
      const { data, error } = await _supabase
        .from('live_stream_moderations')
        .select('*')
        .ilike('target_email', normalizedUser)
        .eq('action_type', 'mute')
        .order('created_at', { ascending: false })
        .limit(15);
      if (!error && Array.isArray(data)) {
        const inactiveIds = new Set();
        const inactiveCases = new Set();
        data.forEach((row) => {
          if (!isSanctionCurrentlyActive(row, nowMs)) {
            if (row.id) inactiveIds.add(String(row.id));
            if (row.case_number) inactiveCases.add(String(row.case_number));
            removeLocalStreamTimeout(row);
          }
        });
        const activeMatches = data.filter((row) => isSanctionCurrentlyActive(row, nowMs) && matchesTargetScope(row));
        if (activeMatches.length > 0) {
          activeMatches.sort((a, b) => new Date(b.expires_at || 0).getTime() - new Date(a.expires_at || 0).getTime());
          writeLocalStreamTimeout(activeMatches[0]);
          return activeMatches[0];
        }
        const remainingLocal = localMatches.filter((loc) =>
          !inactiveIds.has(String(loc.id || '')) && !inactiveCases.has(String(loc.case_number || ''))
        );
        return remainingLocal.length > 0 ? remainingLocal[0] : null;
      }
    } catch (_e) {}
  }

  if (localMatches.length > 0) {
    localMatches.sort((a, b) => new Date(b.expires_at || 0).getTime() - new Date(a.expires_at || 0).getTime());
    return localMatches[0];
  }
  return null;
}

export function clearViewerChatMuteUi() {
  if (chatMuteCountdownInterval) {
    clearInterval(chatMuteCountdownInterval);
    chatMuteCountdownInterval = null;
  }
  activeChatMuteRecord = null;
  document.getElementById('live-chat-mute-banner')?.remove();
  const input = document.getElementById('live-chat-input');
  const sendBtn = document.getElementById('live-chat-send-btn');
  if (input) {
    input.disabled = false;
    input.placeholder = isCurrentUserHost() ? 'Als Host schreiben...' : 'Nachricht in den Chat schreiben...';
    input.style.opacity = '1';
  }
  if (sendBtn) {
    sendBtn.disabled = false;
    sendBtn.style.opacity = '1';
  }
}

export function applyViewerChatMuteUi(muteRecord) {
  if (!muteRecord || !isSanctionCurrentlyActive(muteRecord, Date.now())) {
    clearViewerChatMuteUi();
    return;
  }
  writeLocalStreamTimeout(muteRecord);
  activeChatMuteRecord = muteRecord;
  const chatInputContainer = document.getElementById('live-chat-input-container');
  const input = document.getElementById('live-chat-input');
  const sendBtn = document.getElementById('live-chat-send-btn');

  const updateMuteLabels = () => {
    if (!activeChatMuteRecord || !isSanctionCurrentlyActive(activeChatMuteRecord, Date.now())) {
      clearViewerChatMuteUi();
      return;
    }
    const remaining = formatRemainingTimeoutLabel(activeChatMuteRecord.expires_at);
    if (remaining === 'Abgelaufen') {
      clearViewerChatMuteUi();
      return;
    }
    if (input) {
      input.disabled = true;
      input.value = '';
      input.placeholder = `🔇 Im Chat stummgeschaltet (${remaining})`;
      input.style.opacity = '0.55';
    }
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.style.opacity = '0.5';
    }
    const countdownEl = document.getElementById('live-chat-mute-countdown');
    if (countdownEl) countdownEl.textContent = remaining;
  };

  if (chatInputContainer) {
    let banner = document.getElementById('live-chat-mute-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'live-chat-mute-banner';
      banner.setAttribute('role', 'status');
      banner.style.cssText = 'background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.55);color:#fecaca;border-radius:8px;padding:6px 10px;font-size:10px;line-height:1.35;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;gap:8px;';
      chatInputContainer.prepend(banner);
    }
    banner.innerHTML = `<span>🔇 <strong>Chat-Mute aktiv:</strong> ${escapeHtml(String(muteRecord.reason || 'Chat-Regeln beachten').trim())}</span><strong id="live-chat-mute-countdown" style="color:#fca5a5;white-space:nowrap;">${escapeHtml(formatRemainingTimeoutLabel(muteRecord.expires_at))}</strong>`;
  }
  updateMuteLabels();
  if (chatMuteCountdownInterval) clearInterval(chatMuteCountdownInterval);
  chatMuteCountdownInterval = setInterval(updateMuteLabels, 1000);
}

export async function handleViewerSanctioned(sanctionRecord) {
  if (isHandlingTimeoutRemoval) return;
  isHandlingTimeoutRemoval = true;
  try {
    if (sanctionRecord) writeLocalStreamTimeout(sanctionRecord);
    if (typeof sanctionContext.onCloseFullscreen === 'function') await sanctionContext.onCloseFullscreen();
    showStreamSanctionConfirmModal(sanctionRecord);
  } finally {
    isHandlingTimeoutRemoval = false;
  }
}

export async function handleViewerTimedOut(timeoutRecord) {
  return handleViewerSanctioned(timeoutRecord);
}

export function unsubscribeFromStreamModerations() {
  if (streamModerationChannel) {
    try { _supabase.removeChannel(streamModerationChannel); } catch (_e) {}
    streamModerationChannel = null;
  }
}

export function subscribeToStreamModerations(streamId, hostEmail) {
  unsubscribeFromStreamModerations();
  const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!streamId || !myEmail || !canPollNetwork()) return;
  try {
    streamModerationChannel = _supabase
      .channel(`live-stream-mod-${streamId}-${myEmail}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_stream_moderations' }, async (payload) => {
        const row = payload?.new;
        if (!row || !['timeout', 'ban', 'mute'].includes(row.action_type)) return;
        if (String(row.target_email || '').toLowerCase() !== myEmail) return;
        const sameStream = String(row.stream_id || '') === String(streamId);
        const sameHost = hostEmail && String(row.host_email || '').toLowerCase() === String(hostEmail).toLowerCase();
        if ((sameStream || sameHost) && isSanctionCurrentlyActive(row, Date.now())) {
          if (row.action_type === 'mute') applyViewerChatMuteUi(row);
          else await handleViewerSanctioned(row);
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_stream_moderations' }, (payload) => {
        const row = payload?.new;
        if (!row || String(row.target_email || '').toLowerCase() !== myEmail) return;
        if (row.status === 'revoked' || !isSanctionCurrentlyActive(row, Date.now())) {
          removeLocalStreamTimeout(row);
          if (row.action_type === 'mute') clearViewerChatMuteUi();
        }
      })
      .subscribe();
  } catch (_e) {}
}

function populateParticipantsDatalist(datalistId) {
  const datalist = document.getElementById(datalistId);
  if (!datalist) return;
  datalist.innerHTML = '';
  (sanctionContext.participants || []).forEach((email) => {
    if (!state.currentUserEmail || String(email).toLowerCase() !== state.currentUserEmail.toLowerCase()) {
      const opt = document.createElement('option');
      opt.value = email;
      datalist.appendChild(opt);
    }
  });
}

function ensureTimeoutModalInDom() {
  let modal = document.getElementById('stream-timeout-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'stream-timeout-modal';
  modal.className = 'hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'stream-timeout-modal-title');
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(9,13,22,0.92);z-index:30000;display:flex;align-items:center;justify-content:center;padding:16px;backdrop-filter:blur(6px);';
  modal.innerHTML = `<div class="container-box" style="width:100%;max-width:440px;border:1px solid rgba(245,158,11,0.45);box-shadow:0 20px 50px rgba(0,0,0,0.85);"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;"><h3 id="stream-timeout-modal-title" style="font-size:16px;font-weight:900;color:#f59e0b;margin:0;">⏳ Zuschauer-Timeout vergeben</h3><button type="button" onclick="closeTimeoutModal()" aria-label="Timeout-Fenster schließen" style="background:rgba(255,255,255,0.08);border:1px solid var(--border);color:var(--text);width:30px;height:30px;border-radius:50%;cursor:pointer;font-weight:900;">✕</button></div><p style="font-size:11px;color:var(--text-muted);margin-bottom:12px;line-height:1.4;">Schließt den Zuschauer vorübergehend aus deinem Live-Stream aus. Dauer und Begründung sind Pflichtangaben.</p><label for="timeout-target-input" style="font-size:11px;font-weight:700;color:var(--text-muted);display:block;margin-bottom:4px;">Betroffener Zuschauer (E-Mail oder @Benutzername):</label><input type="text" id="timeout-target-input" list="timeout-participants-datalist" placeholder="z. B. user@uni.ac.at oder @username" style="margin-bottom:10px;"><datalist id="timeout-participants-datalist"></datalist><div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">Timeout-Dauer wählen:</div><div id="timeout-duration-group" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;"><button type="button" data-timeout-mins="10" onclick="selectTimeoutDuration(10)" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:900;cursor:pointer;background:rgba(245,158,11,0.24);border:2px solid #f59e0b;color:#fff;">10 Min.</button><button type="button" data-timeout-mins="30" onclick="selectTimeoutDuration(30)" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text);">30 Min.</button><button type="button" data-timeout-mins="60" onclick="selectTimeoutDuration(60)" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text);">60 Min.</button></div><label for="timeout-reason-input" style="font-size:11px;font-weight:700;color:var(--text-muted);display:block;margin-bottom:4px;">Pflichtbegründung:</label><textarea id="timeout-reason-input" rows="3" placeholder="Warum wird dieser Zuschauer ausgeschlossen? (Pflichtfeld)" style="resize:none;margin-bottom:6px;"></textarea><div id="timeout-form-error" class="hidden" role="alert" style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:10px;"></div><div style="display:flex;gap:8px;margin-top:6px;"><button type="button" onclick="submitStreamTimeout()" class="btn" style="margin-top:0;background:linear-gradient(135deg,#f59e0b,#ef4444);color:#fff;font-weight:900;">⏳ Timeout aussprechen</button><button type="button" onclick="closeTimeoutModal()" class="btn btn-secondary" style="margin-top:0;width:auto;">Abbrechen</button></div></div>`;
  modal.addEventListener('click', (e) => { if (e.target === modal) closeTimeoutModal(); });
  document.body.appendChild(modal);
  return modal;
}

export function selectTimeoutDuration(minutes) {
  const mins = ALLOWED_TIMEOUT_DURATIONS.includes(Number(minutes)) ? Number(minutes) : 10;
  selectedTimeoutDurationMinutes = mins;
  document.querySelectorAll('#timeout-duration-group button[data-timeout-mins]').forEach((btn) => {
    const sel = Number(btn.getAttribute('data-timeout-mins')) === mins;
    btn.style.background = sel ? 'rgba(245,158,11,0.24)' : 'var(--surface-subtle)';
    btn.style.border = sel ? '2px solid #f59e0b' : '1px solid var(--border)';
    btn.style.color = sel ? '#fff' : 'var(--text)';
    btn.style.fontWeight = sel ? '900' : '800';
  });
}

export function openTimeoutModal(prefillTargetEmail = '') {
  triggerUserActivity();
  if (!canCurrentUserModerate()) { alert('Nur der Streamer oder ernannte Moderatoren können einen Timeout vergeben.'); return; }
  const modal = ensureTimeoutModalInDom();
  const targetInput = document.getElementById('timeout-target-input');
  const reasonInput = document.getElementById('timeout-reason-input');
  const errorBox = document.getElementById('timeout-form-error');
  populateParticipantsDatalist('timeout-participants-datalist');
  if (targetInput) targetInput.value = prefillTargetEmail || '';
  if (reasonInput) reasonInput.value = '';
  if (errorBox) { errorBox.textContent = ''; errorBox.classList.add('hidden'); }
  selectTimeoutDuration(10);
  modal.classList.remove('hidden');
  requestAnimationFrame(() => { if (prefillTargetEmail && reasonInput) reasonInput.focus(); else if (targetInput) targetInput.focus(); });
}

export function closeTimeoutModal() {
  document.getElementById('stream-timeout-modal')?.classList.add('hidden');
}

export async function submitStreamTimeout() {
  triggerUserActivity();
  const targetRaw = document.getElementById('timeout-target-input')?.value.trim() || '';
  const reason = document.getElementById('timeout-reason-input')?.value.trim() || '';
  const errorBox = document.getElementById('timeout-form-error');
  const showErr = (msg) => { if (errorBox) { errorBox.textContent = msg; errorBox.classList.remove('hidden'); } else alert(msg); };
  if (!canCurrentUserModerate() || !sanctionContext.streamId) { showErr('Keine Berechtigung oder kein aktiver Stream vorhanden.'); return; }
  if (!targetRaw) { showErr('Bitte gib die E-Mail-Adresse oder den @Benutzernamen des Zuschauers ein.'); return; }
  if (!reason || reason.length < 3) { showErr('Bitte gib eine gültige Pflichtbegründung (mind. 3 Zeichen) ein.'); return; }
  if (!validateInputOrAlert(reason)) return;
  const resolvedTarget = await resolveTargetUserEmail(targetRaw);
  if (!resolvedTarget) { showErr('Zuschauer konnte nicht eindeutig erkannt werden.'); return; }
  if (state.currentUserEmail && resolvedTarget.toLowerCase() === state.currentUserEmail.toLowerCase()) { showErr('Du kannst dir keinen eigenen Timeout geben.'); return; }
  if (sanctionContext.hostEmail && resolvedTarget.toLowerCase() === sanctionContext.hostEmail.toLowerCase()) { showErr('Der Host des Streams kann keinen Timeout erhalten.'); return; }
  if (!isCurrentUserHost() && isStreamModerator(resolvedTarget, sanctionContext.hostEmail)) { showErr('Ein anderer Moderator kann nur vom Streamer sanktioniert werden.'); return; }

  const durationMins = ALLOWED_TIMEOUT_DURATIONS.includes(selectedTimeoutDurationMinutes) ? selectedTimeoutDurationMinutes : 10;
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + durationMins * 60 * 1000).toISOString();
  const caseNumber = generateModerationCaseNumber('TO');
  const moderationRecord = {
    id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `to_${Date.now()}`,
    case_number: caseNumber,
    stream_id: String(sanctionContext.streamId),
    host_email: String(sanctionContext.hostEmail || state.currentUserEmail || '').toLowerCase(),
    moderator_email: String(state.currentUserEmail || '').toLowerCase(),
    target_email: resolvedTarget,
    action_type: 'timeout',
    duration_minutes: durationMins,
    reason,
    status: 'active',
    created_at: nowIso,
    expires_at: expiresAtIso
  };
  writeLocalStreamTimeout(moderationRecord);
  if (canPollNetwork()) {
    try { const { error } = await _supabase.from('live_stream_moderations').insert([moderationRecord]); if (error && isNetworkError(error)) renderOfflineBanner(true); } catch (_dbErr) {}
    try { await _supabase.from('live_chat_messages').insert([{ id: crypto.randomUUID(), stream_id: sanctionContext.streamId, sender_email: state.currentUserEmail, message_text: `⏳ ${resolvedTarget.split('@')[0]} wurde für ${durationMins} Min. aus dem Stream ausgeschlossen. (Grund: ${escapeHtml(reason)})`, created_at: nowIso }]); } catch (_chatErr) {}
  }
  if (typeof sanctionContext.onSendSignal === 'function') {
    sanctionContext.onSendSignal({
      type: 'user-timeout', action_type: 'timeout', streamId: String(sanctionContext.streamId), stream_id: String(sanctionContext.streamId),
      targetEmail: resolvedTarget, target_email: resolvedTarget, hostEmail: moderationRecord.host_email, host_email: moderationRecord.host_email,
      duration_minutes: durationMins, reason, expires_at: expiresAtIso, case_number: caseNumber
    });
  }
  const mailResult = await notifyStreamerOfModerationAction(moderationRecord, { streamTitle: sanctionContext.streamTitle });
  closeTimeoutModal();
  alert(`⏳ Timeout über ${durationMins} Minuten gegen ${resolvedTarget} ausgesprochen (Fall-Nr.: ${caseNumber}).${formatMailFeedbackNotice(mailResult)}`);
}

function ensureMuteModalInDom() {
  let modal = document.getElementById('stream-mute-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'stream-mute-modal';
  modal.className = 'hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'stream-mute-modal-title');
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(9,13,22,0.92);z-index:30000;display:flex;align-items:center;justify-content:center;padding:16px;backdrop-filter:blur(6px);';
  modal.innerHTML = `<div class="container-box" style="width:100%;max-width:440px;border:1px solid rgba(129,140,248,0.55);box-shadow:0 20px 50px rgba(0,0,0,0.85);"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;"><h3 id="stream-mute-modal-title" style="font-size:16px;font-weight:900;color:#818cf8;margin:0;">🔇 Chat-Stummschaltung (Mute)</h3><button type="button" onclick="closeMuteModal()" aria-label="Mute-Fenster schließen" style="background:rgba(255,255,255,0.08);border:1px solid var(--border);color:var(--text);width:30px;height:30px;border-radius:50%;cursor:pointer;font-weight:900;">✕</button></div><p style="font-size:11px;color:var(--text-muted);margin-bottom:12px;line-height:1.4;">Schaltet den Zuschauer vorübergehend im Live-Chat stumm. Der Stream bleibt weiter sichtbar.</p><label for="mute-target-input" style="font-size:11px;font-weight:700;color:var(--text-muted);display:block;margin-bottom:4px;">Betroffener Zuschauer (E-Mail oder @Benutzername):</label><input type="text" id="mute-target-input" list="mute-participants-datalist" placeholder="z. B. user@uni.ac.at oder @username" style="margin-bottom:10px;"><datalist id="mute-participants-datalist"></datalist><div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">Mute-Dauer wählen:</div><div id="mute-duration-group" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;"><button type="button" data-mute-mins="10" onclick="selectMuteDuration(10)" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:900;cursor:pointer;background:rgba(99,102,241,0.28);border:2px solid #818cf8;color:#fff;">10 Min.</button><button type="button" data-mute-mins="30" onclick="selectMuteDuration(30)" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text);">30 Min.</button><button type="button" data-mute-mins="60" onclick="selectMuteDuration(60)" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text);">60 Min.</button></div><label for="mute-reason-input" style="font-size:11px;font-weight:700;color:var(--text-muted);display:block;margin-bottom:4px;">Begründung:</label><textarea id="mute-reason-input" rows="2" placeholder="Grund für die Chat-Stummschaltung (z. B. Spam im Chat)" style="resize:none;margin-bottom:6px;"></textarea><div id="mute-form-error" class="hidden" role="alert" style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:10px;"></div><div style="display:flex;gap:8px;margin-top:6px;"><button type="button" onclick="submitStreamMute()" class="btn" style="margin-top:0;background:linear-gradient(135deg,#6366f1,#4f46e5);color:#fff;font-weight:900;">🔇 Stummschalten</button><button type="button" onclick="closeMuteModal()" class="btn btn-secondary" style="margin-top:0;width:auto;">Abbrechen</button></div></div>`;
  modal.addEventListener('click', (e) => { if (e.target === modal) closeMuteModal(); });
  document.body.appendChild(modal);
  return modal;
}

export function selectMuteDuration(minutes) {
  const mins = ALLOWED_MUTE_DURATIONS.includes(Number(minutes)) ? Number(minutes) : 10;
  selectedMuteDurationMinutes = mins;
  document.querySelectorAll('#mute-duration-group button[data-mute-mins]').forEach((btn) => {
    const sel = Number(btn.getAttribute('data-mute-mins')) === mins;
    btn.style.background = sel ? 'rgba(99,102,241,0.28)' : 'var(--surface-subtle)';
    btn.style.border = sel ? '2px solid #818cf8' : '1px solid var(--border)';
    btn.style.color = sel ? '#fff' : 'var(--text)';
    btn.style.fontWeight = sel ? '900' : '800';
  });
}

export function openMuteModal(prefillTargetEmail = '') {
  triggerUserActivity();
  if (!canCurrentUserModerate()) { alert('Nur der Streamer oder ernannte Moderatoren können Zuschauer im Chat stummschalten.'); return; }
  const modal = ensureMuteModalInDom();
  const targetInput = document.getElementById('mute-target-input');
  const reasonInput = document.getElementById('mute-reason-input');
  const errorBox = document.getElementById('mute-form-error');
  populateParticipantsDatalist('mute-participants-datalist');
  if (targetInput) targetInput.value = prefillTargetEmail || '';
  if (reasonInput) reasonInput.value = '';
  if (errorBox) { errorBox.textContent = ''; errorBox.classList.add('hidden'); }
  selectMuteDuration(10);
  modal.classList.remove('hidden');
  requestAnimationFrame(() => { if (prefillTargetEmail && reasonInput) reasonInput.focus(); else if (targetInput) targetInput.focus(); });
}

export function closeMuteModal() {
  document.getElementById('stream-mute-modal')?.classList.add('hidden');
}

export async function submitStreamMute() {
  triggerUserActivity();
  const targetRaw = document.getElementById('mute-target-input')?.value.trim() || '';
  const reasonInput = document.getElementById('mute-reason-input')?.value.trim() || '';
  const reason = reasonInput || 'Chat-Stummschaltung durch Moderation';
  const errorBox = document.getElementById('mute-form-error');
  const showErr = (msg) => { if (errorBox) { errorBox.textContent = msg; errorBox.classList.remove('hidden'); } else alert(msg); };
  if (!canCurrentUserModerate() || !sanctionContext.streamId) { showErr('Keine Berechtigung oder kein aktiver Stream vorhanden.'); return; }
  if (!targetRaw) { showErr('Bitte gib die E-Mail-Adresse oder den @Benutzernamen des Zuschauers ein.'); return; }
  if (!validateInputOrAlert(reason)) return;
  const resolvedTarget = await resolveTargetUserEmail(targetRaw);
  if (!resolvedTarget) { showErr('Zuschauer konnte nicht eindeutig erkannt werden.'); return; }
  if (state.currentUserEmail && resolvedTarget.toLowerCase() === state.currentUserEmail.toLowerCase()) { showErr('Du kannst dich nicht selbst stummschalten.'); return; }
  if (sanctionContext.hostEmail && resolvedTarget.toLowerCase() === sanctionContext.hostEmail.toLowerCase()) { showErr('Der Host des Streams kann nicht stummgeschaltet werden.'); return; }
  if (!isCurrentUserHost() && isStreamModerator(resolvedTarget, sanctionContext.hostEmail)) { showErr('Ein anderer Moderator kann nur vom Streamer stummgeschaltet werden.'); return; }

  const durationMins = ALLOWED_MUTE_DURATIONS.includes(selectedMuteDurationMinutes) ? selectedMuteDurationMinutes : 10;
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + durationMins * 60 * 1000).toISOString();
  const caseNumber = generateModerationCaseNumber('MUTE');
  const moderationRecord = {
    id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `mute_${Date.now()}`,
    case_number: caseNumber,
    stream_id: String(sanctionContext.streamId),
    host_email: String(sanctionContext.hostEmail || state.currentUserEmail || '').toLowerCase(),
    moderator_email: String(state.currentUserEmail || '').toLowerCase(),
    target_email: resolvedTarget,
    action_type: 'mute',
    duration_minutes: durationMins,
    duration_months: null,
    is_permanent: false,
    reason,
    status: 'active',
    created_at: nowIso,
    expires_at: expiresAtIso
  };
  writeLocalStreamTimeout(moderationRecord);
  if (canPollNetwork()) {
    try { const { error } = await _supabase.from('live_stream_moderations').insert([moderationRecord]); if (error && isNetworkError(error)) renderOfflineBanner(true); } catch (_dbErr) {}
    try { await _supabase.from('live_chat_messages').insert([{ id: crypto.randomUUID(), stream_id: sanctionContext.streamId, sender_email: state.currentUserEmail, message_text: `🔇 ${resolvedTarget.split('@')[0]} wurde für ${durationMins} Min. im Chat stummgeschaltet. (Grund: ${escapeHtml(reason)})`, created_at: nowIso }]); } catch (_chatErr) {}
  }
  if (typeof sanctionContext.onSendSignal === 'function') {
    sanctionContext.onSendSignal({
      type: 'user-mute', action_type: 'mute', streamId: String(sanctionContext.streamId), stream_id: String(sanctionContext.streamId),
      targetEmail: resolvedTarget, target_email: resolvedTarget, hostEmail: moderationRecord.host_email, host_email: moderationRecord.host_email,
      duration_minutes: durationMins, reason, expires_at: expiresAtIso, case_number: caseNumber
    });
  }
  const mailResult = await notifyStreamerOfModerationAction(moderationRecord, { streamTitle: sanctionContext.streamTitle });
  closeMuteModal();
  alert(`🔇 Chat-Mute über ${durationMins} Minuten gegen ${resolvedTarget} aktiviert (Fall-Nr.: ${caseNumber}).${formatMailFeedbackNotice(mailResult)}`);
}

function ensureBanModalInDom() {
  let modal = document.getElementById('stream-ban-modal');
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'stream-ban-modal';
  modal.className = 'hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'stream-ban-modal-title');
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(9,13,22,0.92);z-index:30000;display:flex;align-items:center;justify-content:center;padding:16px;backdrop-filter:blur(6px);';
  modal.innerHTML = `<div class="container-box" style="width:100%;max-width:450px;border:1px solid rgba(239,68,68,0.55);box-shadow:0 20px 50px rgba(0,0,0,0.85);"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;"><h3 id="stream-ban-modal-title" style="font-size:16px;font-weight:900;color:#ef4444;margin:0;">🚫 Zuschauer bannen</h3><button type="button" onclick="closeBanModal()" aria-label="Bann-Fenster schließen" style="background:rgba(255,255,255,0.08);border:1px solid var(--border);color:var(--text);width:30px;height:30px;border-radius:50%;cursor:pointer;font-weight:900;">✕</button></div><p style="font-size:11px;color:var(--text-muted);margin-bottom:12px;line-height:1.4;">Sperrt den Zuschauer dauerhaft oder für mehrere Monate aus deinen Live-Streams und vergibt eine eindeutige Fallnummer.</p><label for="ban-target-input" style="font-size:11px;font-weight:700;color:var(--text-muted);display:block;margin-bottom:4px;">Betroffener Zuschauer (E-Mail oder @Benutzername):</label><input type="text" id="ban-target-input" list="ban-participants-datalist" placeholder="z. B. user@uni.ac.at oder @username" style="margin-bottom:10px;"><datalist id="ban-participants-datalist"></datalist><div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:6px;">Bann-Dauer wählen:</div><div id="ban-duration-group" style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin-bottom:12px;"><button type="button" data-ban-option="1" onclick="selectBanOption('1')" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:900;cursor:pointer;background:rgba(239,68,68,0.24);border:2px solid #ef4444;color:#fff;">1 Monat</button><button type="button" data-ban-option="3" onclick="selectBanOption('3')" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text);">3 Monate</button><button type="button" data-ban-option="6" onclick="selectBanOption('6')" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text);">6 Monate</button><button type="button" data-ban-option="permanent" onclick="selectBanOption('permanent')" style="padding:9px 6px;border-radius:10px;font-size:12px;font-weight:800;cursor:pointer;background:var(--surface-subtle);border:1px solid var(--border);color:var(--text);">Permanent</button></div><label for="ban-reason-input" style="font-size:11px;font-weight:700;color:var(--text-muted);display:block;margin-bottom:4px;">Pflichtbegründung:</label><textarea id="ban-reason-input" rows="3" placeholder="Warum wird dieser Zuschauer gebannt? (Pflichtfeld)" style="resize:none;margin-bottom:6px;"></textarea><div id="ban-form-error" class="hidden" role="alert" style="font-size:11px;color:#ef4444;font-weight:700;margin-bottom:10px;"></div><div style="display:flex;gap:8px;margin-top:6px;"><button type="button" onclick="submitStreamBan()" class="btn" style="margin-top:0;background:linear-gradient(135deg,#ef4444,#991b1b);color:#fff;font-weight:900;">🚫 Bann aussprechen</button><button type="button" onclick="closeBanModal()" class="btn btn-secondary" style="margin-top:0;width:auto;">Abbrechen</button></div></div>`;
  modal.addEventListener('click', (e) => { if (e.target === modal) closeBanModal(); });
  document.body.appendChild(modal);
  return modal;
}

export function selectBanOption(optionValue) {
  const normalized = ALLOWED_BAN_OPTIONS.includes(String(optionValue)) ? String(optionValue) : '1';
  selectedBanOption = normalized;
  document.querySelectorAll('#ban-duration-group button[data-ban-option]').forEach((btn) => {
    const sel = String(btn.getAttribute('data-ban-option')) === normalized;
    btn.style.background = sel ? 'rgba(239,68,68,0.24)' : 'var(--surface-subtle)';
    btn.style.border = sel ? '2px solid #ef4444' : '1px solid var(--border)';
    btn.style.color = sel ? '#fff' : 'var(--text)';
    btn.style.fontWeight = sel ? '900' : '800';
  });
}

export function openBanModal(prefillTargetEmail = '') {
  triggerUserActivity();
  if (!canCurrentUserModerate()) { alert('Nur der Streamer oder ernannte Moderatoren können einen Bann verhängen.'); return; }
  const modal = ensureBanModalInDom();
  const targetInput = document.getElementById('ban-target-input');
  const reasonInput = document.getElementById('ban-reason-input');
  const errorBox = document.getElementById('ban-form-error');
  populateParticipantsDatalist('ban-participants-datalist');
  if (targetInput) targetInput.value = prefillTargetEmail || '';
  if (reasonInput) reasonInput.value = '';
  if (errorBox) { errorBox.textContent = ''; errorBox.classList.add('hidden'); }
  selectBanOption('1');
  modal.classList.remove('hidden');
  requestAnimationFrame(() => { if (prefillTargetEmail && reasonInput) reasonInput.focus(); else if (targetInput) targetInput.focus(); });
}

export function closeBanModal() {
  document.getElementById('stream-ban-modal')?.classList.add('hidden');
}

export async function submitStreamBan() {
  triggerUserActivity();
  const targetRaw = document.getElementById('ban-target-input')?.value.trim() || '';
  const reason = document.getElementById('ban-reason-input')?.value.trim() || '';
  const errorBox = document.getElementById('ban-form-error');
  const showErr = (msg) => { if (errorBox) { errorBox.textContent = msg; errorBox.classList.remove('hidden'); } else alert(msg); };
  if (!canCurrentUserModerate() || !sanctionContext.streamId) { showErr('Keine Berechtigung oder kein aktiver Stream vorhanden.'); return; }
  if (!targetRaw) { showErr('Bitte gib die E-Mail-Adresse oder den @Benutzernamen des Zuschauers ein.'); return; }
  if (!reason || reason.length < 3) { showErr('Bitte gib eine gültige Pflichtbegründung (mind. 3 Zeichen) ein.'); return; }
  if (!validateInputOrAlert(reason)) return;
  const resolvedTarget = await resolveTargetUserEmail(targetRaw);
  if (!resolvedTarget) { showErr('Zuschauer konnte nicht eindeutig erkannt werden.'); return; }
  if (state.currentUserEmail && resolvedTarget.toLowerCase() === state.currentUserEmail.toLowerCase()) { showErr('Du kannst dich nicht selbst bannen.'); return; }
  if (sanctionContext.hostEmail && resolvedTarget.toLowerCase() === sanctionContext.hostEmail.toLowerCase()) { showErr('Der Host des Streams kann nicht gebannt werden.'); return; }
  if (!isCurrentUserHost() && isStreamModerator(resolvedTarget, sanctionContext.hostEmail)) { showErr('Ein anderer Moderator kann nur vom Streamer gebannt werden.'); return; }

  const isPermanent = selectedBanOption === 'permanent';
  const durationMonths = isPermanent ? null : Number(selectedBanOption) || 1;
  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const expiresAtIso = isPermanent ? null : addMonthsToDate(nowDate, durationMonths).toISOString();
  const caseNumber = generateModerationCaseNumber('BAN');
  const durationLabel = isPermanent ? 'permanent' : `für ${durationMonths} ${durationMonths === 1 ? 'Monat' : 'Monate'}`;
  const moderationRecord = {
    id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `ban_${Date.now()}`,
    case_number: caseNumber,
    stream_id: String(sanctionContext.streamId),
    host_email: String(sanctionContext.hostEmail || state.currentUserEmail || '').toLowerCase(),
    moderator_email: String(state.currentUserEmail || '').toLowerCase(),
    target_email: resolvedTarget,
    action_type: 'ban',
    duration_minutes: null,
    duration_months: durationMonths,
    is_permanent: isPermanent,
    reason,
    status: 'active',
    created_at: nowIso,
    expires_at: expiresAtIso
  };
  writeLocalStreamTimeout(moderationRecord);
  if (canPollNetwork()) {
    try { const { error } = await _supabase.from('live_stream_moderations').insert([moderationRecord]); if (error && isNetworkError(error)) renderOfflineBanner(true); } catch (_dbErr) {}
    try { await _supabase.from('live_chat_messages').insert([{ id: crypto.randomUUID(), stream_id: sanctionContext.streamId, sender_email: state.currentUserEmail, message_text: `🚫 ${resolvedTarget.split('@')[0]} wurde ${durationLabel} aus dem Stream gebannt. (Fall-Nr.: ${escapeHtml(caseNumber)} • Grund: ${escapeHtml(reason)})`, created_at: nowIso }]); } catch (_chatErr) {}
  }
  if (typeof sanctionContext.onSendSignal === 'function') {
    sanctionContext.onSendSignal({
      type: 'user-ban', action_type: 'ban', streamId: String(sanctionContext.streamId), stream_id: String(sanctionContext.streamId),
      targetEmail: resolvedTarget, target_email: resolvedTarget, hostEmail: moderationRecord.host_email, host_email: moderationRecord.host_email,
      duration_months: durationMonths, is_permanent: isPermanent, reason, expires_at: expiresAtIso, case_number: caseNumber
    });
  }
  const mailResult = await notifyStreamerOfModerationAction(moderationRecord, { streamTitle: sanctionContext.streamTitle });
  closeBanModal();
  alert(`🚫 Bann (${durationLabel}) gegen ${resolvedTarget} verhängt!\nEindeutige Fallnummer: ${caseNumber}${formatMailFeedbackNotice(mailResult)}`);
}

window.openTimeoutModal = openTimeoutModal;
window.closeTimeoutModal = closeTimeoutModal;
window.selectTimeoutDuration = selectTimeoutDuration;
window.submitStreamTimeout = submitStreamTimeout;
window.openMuteModal = openMuteModal;
window.closeMuteModal = closeMuteModal;
window.selectMuteDuration = selectMuteDuration;
window.submitStreamMute = submitStreamMute;
window.openBanModal = openBanModal;
window.closeBanModal = closeBanModal;
window.selectBanOption = selectBanOption;
window.submitStreamBan = submitStreamBan;
window.showStreamSanctionConfirmModal = showStreamSanctionConfirmModal;
window.closeStreamSanctionConfirmModal = closeStreamSanctionConfirmModal;