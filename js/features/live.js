// js/features/live.js • PURE LOGIC Live-Stream (WebRTC + Canvas-Fallback, Audio-Only/Podcast Punkt 44, UX-Punkt 4 Moderation-Menü, Mobile-Overlay, Inaktivität, Studio & Cheers, Monatsranking, Host/Mod-Controls, Auto-Redirect, Sanktionen via live-sanctions.js, E-Mail-Benachrichtigung Punkt 60, Straf-Datenbank Punkt 61, Entbannungsantrag Punkt 62, Geschenke/Sounds, Rubber-Stamp, PC-Chat, Offline-Schutz, Folgen-Button Punkt 47 & atomare Punkte-RPCs Punkt 65)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { loadStreamModerators, isStreamModerator, canModerateStream, setLiveModerationContext, clearStreamModerators, subscribeToStreamModerators, unsubscribeFromStreamModerators, syncModeratorsFromBroadcast, openModeratorManagerModal, closeModeratorManagerModal } from './live-moderation.js';
import { flushPendingModerationEmails } from './live-moderation-mail.js';
import { openStreamerModerationDbModal, closeStreamerModerationDbModal } from './live-moderation-history.js';
import { openUnbanAppealModal } from './live-unban-appeals.js';
import { openCreatorStudioModal, closeCreatorStudioModal, openCheerTipModal, closeCheerTipModal } from './creator-rewards.js';
import { isPodcastStream, initPodcastRoomStage, cleanupPodcastRoom, handlePodcastSignal, setPodcastHostMicState, setPodcastRemoteStream, syncPodcastMuteForAllElements, updatePodcastModerationPermission } from './podcast-room.js';
import {
  setLiveSanctionsContext,
  resetLiveSanctionsContext,
  getActiveChatMuteRecord,
  syncViewerChatMuteBannerIfActive,
  formatRemainingTimeoutLabel,
  showStreamSanctionConfirmModal,
  closeStreamSanctionConfirmModal,
  checkActiveStreamSanction,
  checkActiveChatMute,
  clearViewerChatMuteUi,
  applyViewerChatMuteUi,
  handleViewerSanctioned,
  subscribeToStreamModerations,
  unsubscribeFromStreamModerations,
  openTimeoutModal,
  closeTimeoutModal,
  selectTimeoutDuration,
  submitStreamTimeout,
  openMuteModal,
  closeMuteModal,
  selectMuteDuration,
  submitStreamMute,
  openBanModal,
  closeBanModal,
  selectBanOption,
  submitStreamBan
} from './live-sanctions.js';

export {
  openTimeoutModal,
  closeTimeoutModal,
  selectTimeoutDuration,
  submitStreamTimeout,
  openMuteModal,
  closeMuteModal,
  selectMuteDuration,
  submitStreamMute,
  openBanModal,
  closeBanModal,
  selectBanOption,
  submitStreamBan,
  showStreamSanctionConfirmModal,
  closeStreamSanctionConfirmModal
};

const MAX_STREAM_DURATION_MS = 12 * 60 * 60 * 1000;
const WARNING_BEFORE_END_MS = 15 * 60 * 1000;
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000;
const INACTIVITY_WARNING_MS = 2 * 60 * 1000;
const GRID_POLL_MS = 2500;
const VIEWER_POLL_MS = 1500;
const FRAME_POLL_MS = 400;
const HOST_FRAME_BROADCAST_MS = 500;
const CHAT_POLL_MS = 2500;
const SUBSCRIPTION_COST_POINTS = 150;
const SUBSCRIPTION_RANKING_POINTS = 5000;
const WEBRTC_ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];

let localStream = null, activeStreamId = null, activeStreamHostEmail = '', activeStreamTitle = '', activeStreamMode = 'video', activePodcastTopic = '';
let activeViewerTrackedStreamId = null, activeStreamExpiresAtMs = null, warningShownForStreamId = null;
let selectedStreamMode = 'video', selectedMainCategory = '💬 Plaudern', selectedSubCategory = 'Allgemein', currentActiveFilter = 'Alle';
let viewerInterval = null, chatPollInterval = null, chatChannel = null, streamGridChannel = null, streamStatusChannel = null;
let broadcastInterval = null, framePollInterval = null, gridPollInterval = null, streamLimitCheckInterval = null, inactivityCheckInterval = null;
let lastLiveActivityAt = Date.now(), inactivityWarningShown = false, inactivityIsHost = false, inactivityBoundModal = null, inactivityEventListener = null;
let isFetchingFrame = false, isRedirectingAfterEnd = false, redirectToastTimer = null, audioCtx = null;
let desktopChatOpacity = 0.6, desktopChatCollapsed = false;
let webrtcSignalChannel = null, myPeerId = null, viewerPeerConnection = null, viewerRemoteStream = null, viewerPendingCandidates = [], viewerJoinRetryInterval = null, viewerTargetHostPeerId = null;
let isHostMicMuted = false, isHostCamHidden = false, currentCameraFacingMode = 'user';
const hostPeerConnections = new Map(), hostPendingCandidates = new Map();
const animatedGiftMsgIds = new Set(), endedStreamIds = new Set(), activeStreamChatParticipants = new Set();

const campusGifts = [
  { id: 1, name: 'Kaffee ☕', cost: 10 }, { id: 2, name: 'Brezel 🥨', cost: 20 }, { id: 3, name: 'Energiedrink ⚡', cost: 35 },
  { id: 4, name: 'Pizza-Slice 🍕', cost: 50 }, { id: 5, name: 'Skript 📖', cost: 75 }, { id: 6, name: 'Club Mate 🧉', cost: 100 },
  { id: 7, name: 'Spickzettel 📝', cost: 150 }, { id: 8, name: 'Tischrechner 🧮', cost: 200 }, { id: 9, name: 'Vorlesungs-Stift ✒️', cost: 300 },
  { id: 10, name: 'Mensa-Gutschein 🍔', cost: 450 }, { id: 11, name: 'Bib-Platz (1. Reihe) 🪑', cost: 600 }, { id: 12, name: 'Hype Rakete 🚀', cost: 800 },
  { id: 13, name: 'Professoren-Respekt 🎓', cost: 1000 }, { id: 14, name: 'Goldene Mensa-Card 💳', cost: 1500 }, { id: 15, name: 'Master-Admin Krone 👑', cost: 2500 }
];
const giftSoundProfiles = {
  1: { notes: [523.25, 659.25], type: 'sine', step: 0.11, dur: 0.22, gain: 0.14 },
  2: { notes: [392.00, 493.88, 587.33], type: 'triangle', step: 0.09, dur: 0.18, gain: 0.14 },
  3: { notes: [440, 554.37, 659.25, 880], type: 'sawtooth', step: 0.06, dur: 0.16, gain: 0.11 },
  4: { notes: [349.23, 440.00, 523.25], type: 'triangle', step: 0.1, dur: 0.22, gain: 0.15 },
  5: { notes: [587.33, 783.99], type: 'sine', step: 0.12, dur: 0.24, gain: 0.13 },
  6: { notes: [493.88, 659.25, 783.99], type: 'square', step: 0.07, dur: 0.16, gain: 0.09 },
  7: { notes: [659.25, 587.33, 783.99], type: 'triangle', step: 0.07, dur: 0.15, gain: 0.12 },
  8: { notes: [783.99, 880.00, 987.77, 1046.50], type: 'sine', step: 0.06, dur: 0.14, gain: 0.12 },
  9: { notes: [440.00, 659.25], type: 'triangle', step: 0.12, dur: 0.25, gain: 0.13 },
  10: { notes: [523.25, 659.25, 783.99, 1046.50], type: 'triangle', step: 0.08, dur: 0.2, gain: 0.15 },
  11: { notes: [329.63, 493.88, 659.25], type: 'sine', step: 0.1, dur: 0.24, gain: 0.14 },
  12: { notes: [261.63, 392.00, 523.25, 783.99, 1046.50], type: 'sawtooth', step: 0.07, dur: 0.22, gain: 0.12 },
  13: { notes: [392.00, 493.88, 587.33, 783.99], type: 'sine', step: 0.11, dur: 0.28, gain: 0.15 },
  14: { notes: [587.33, 739.99, 880.00, 1174.66], type: 'triangle', step: 0.08, dur: 0.26, gain: 0.15 },
  15: { notes: [523.25, 659.25, 783.99, 1046.50, 1318.51], type: 'triangle', step: 0.09, dur: 0.34, gain: 0.17 }
};
const subCategoriesMap = {
  '🎙️ Podcast': ['Campus Talk', 'Vorlesungs-Recap', 'Interview / Q&A', 'Late Night Podcast', 'Kultur & Wien', 'Tech & Karriere'],
  '💬 Plaudern': ['Allgemein', 'Campus Life', 'Late Night Talk', 'Q&A / Frag mich alles', 'Kaffee & Break'],
  '🎮 Gaming': ['World of Warcraft (WoW)', 'Minecraft', 'League of Legends', 'Valorant', 'Apex Legends', 'GTA V', 'Indie Games'],
  '🎵 Musik': ['Rock / Metal', 'Pop & Charts', 'Hip-Hop / Rap', 'Electronic / Techno', 'Lo-Fi / Chill Beats', 'Akustik / Live Jam'],
  '📚 Lernen': ['Study With Me (Pomodoro)', 'Coding & Programming', 'Mathematik & Statistik', 'Vorbereitung Klausur', 'Fremdsprachen']
};

function escapeAttr(str) { return String(str || '').replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function escapeHtml(str) { return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function canPollNetwork() { return typeof navigator === 'undefined' || navigator.onLine !== false; }
function isLiveTabVisible() { const el = document.getElementById('tab-live'); return Boolean(el && !el.classList.contains('hidden')); }
function isCurrentUserStreamHost() { return Boolean(state.currentUserEmail && activeStreamHostEmail && state.currentUserEmail.toLowerCase() === activeStreamHostEmail.toLowerCase()); }
function canCurrentUserModerateStream() { return canModerateStream(state.currentUserEmail, activeStreamHostEmail); }

export function closeLiveModerationMenus() {
  document.querySelectorAll('.live-mod-popover').forEach((menu) => menu.classList.add('hidden'));
  document.querySelectorAll('.live-mod-toggle-btn').forEach((btn) => {
    btn.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
  });
}

export function toggleLiveModerationMenu(menuType = 'host', event = null) {
  if (event) event.stopPropagation();
  resetLiveInactivityTimer();
  const menuId = menuType === 'viewer' ? 'live-viewer-mod-menu' : 'live-host-mod-menu';
  const btnId = menuType === 'viewer' ? 'live-viewer-mod-menu-btn' : 'live-host-mod-menu-btn';
  const menu = document.getElementById(menuId);
  const btn = document.getElementById(btnId);
  if (!menu) return false;
  const willOpen = menu.classList.contains('hidden');
  closeLiveModerationMenus();
  if (willOpen) {
    menu.classList.remove('hidden');
    if (btn) { btn.classList.add('is-open'); btn.setAttribute('aria-expanded', 'true'); }
  }
  return willOpen;
}

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target || !target.closest('.live-mod-menu-wrap')) closeLiveModerationMenus();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeLiveModerationMenus();
});

function getLiveFollowButtonLabels() {
  try {
    const lang = (localStorage.getItem('pure_logic_lang') || localStorage.getItem('lang') || 'de').toLowerCase();
    const t = window.translations?.[lang] || window.translations?.de || {};
    return { follow: t.followBtn || '+ Folgen', following: t.followingBtn || '✓ Gefolgt' };
  } catch (_e) { return { follow: '+ Folgen', following: '✓ Gefolgt' }; }
}

async function loadCombinedFollowingSet() {
  const followedSet = new Set();
  if (!state.currentUserEmail || !canPollNetwork()) return followedSet;
  try {
    const [{ data: follows }, { data: legacyFollows }] = await Promise.all([
      _supabase.from('follows').select('following_email').eq('follower_email', state.currentUserEmail),
      _supabase.from('user_follows').select('following_email').eq('follower_email', state.currentUserEmail)
    ]);
    if (Array.isArray(follows)) follows.forEach((f) => { if (f?.following_email) followedSet.add(String(f.following_email).trim().toLowerCase()); });
    if (Array.isArray(legacyFollows)) legacyFollows.forEach((f) => { if (f?.following_email) followedSet.add(String(f.following_email).trim().toLowerCase()); });
  } catch (_e) {}
  return followedSet;
}

window.toggleStreamHostFollow = async function(hostEmail, btnEl = null) {
  resetLiveInactivityTimer();
  const cleanHost = String(hostEmail || '').trim();
  if (!cleanHost) return false;
  if (typeof window.handleInlineFollowToggle === 'function') return window.handleInlineFollowToggle(cleanHost, btnEl, { skipFollowingReload: true });
  if (typeof window.toggleFollowUser === 'function') return window.toggleFollowUser(cleanHost, { skipFollowingReload: true });
  return false;
};

function getOrCreatePeerId() {
  if (myPeerId) return myPeerId;
  try {
    const stored = sessionStorage.getItem('pure_logic_webrtc_peer_id');
    if (stored) { myPeerId = stored; return myPeerId; }
    const generated = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `peer_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem('pure_logic_webrtc_peer_id', generated);
    myPeerId = generated;
  } catch (_e) { myPeerId = `peer_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`; }
  return myPeerId;
}

function syncModerationContext() {
  const participants = Array.from(activeStreamChatParticipants);
  setLiveModerationContext({ streamId: activeStreamId, hostEmail: activeStreamHostEmail, participants, onModeratorsChanged: refreshChatAndModerationUi, onSendSignal: sendWebRtcSignal, onUserActivity: resetLiveInactivityTimer });
  setLiveSanctionsContext({ streamId: activeStreamId, hostEmail: activeStreamHostEmail, streamTitle: activeStreamTitle, participants, onUserActivity: resetLiveInactivityTimer, onSendSignal: sendWebRtcSignal, onCloseFullscreen: closeLiveFullscreen });
}

window.openLiveModeratorManager = function(prefillEmail = '') {
  closeLiveModerationMenus();
  syncModerationContext();
  openModeratorManagerModal(prefillEmail, { streamId: activeStreamId, hostEmail: activeStreamHostEmail, participants: Array.from(activeStreamChatParticipants), onModeratorsChanged: refreshChatAndModerationUi, onSendSignal: sendWebRtcSignal, onUserActivity: resetLiveInactivityTimer });
};
window.openLiveCheerModal = function() { resetLiveInactivityTimer(); openCheerTipModal(activeStreamId, activeStreamHostEmail, resetLiveInactivityTimer); };

function renderViewerChatInputBar(hostEmail) {
  const chatInputContainer = document.getElementById('live-chat-input-container');
  if (!chatInputContainer || isCurrentUserStreamHost()) return;
  const finalCanModerate = canCurrentUserModerateStream();
  const prevValue = document.getElementById('live-chat-input')?.value || '';
  const modControlsHtml = finalCanModerate ? `
    <span class="live-mod-inline-btn" style="background:rgba(16,185,129,0.2);border:1px solid rgba(16,185,129,0.5);color:#6ee7b7;font-size:10px;font-weight:900;padding:4px 9px;border-radius:14px;">🛡️ Mod</span>
    <button type="button" onclick="openMuteModal()" class="btn live-mod-inline-btn" style="background:rgba(99,102,241,0.28);border:1px solid #818cf8;color:#fff;font-size:10px;font-weight:900;padding:5px 10px;border-radius:14px;width:auto;margin:0;cursor:pointer;">🔇 Mod-Mute</button>
    <button type="button" onclick="openTimeoutModal()" class="btn live-mod-inline-btn" style="background:rgba(245,158,11,0.28);border:1px solid #f59e0b;color:#fff;font-size:10px;font-weight:900;padding:5px 10px;border-radius:14px;width:auto;margin:0;cursor:pointer;">⏳ Mod-Timeout</button>
    <button type="button" onclick="openBanModal()" class="btn live-mod-inline-btn" style="background:rgba(239,68,68,0.28);border:1px solid #ef4444;color:#fff;font-size:10px;font-weight:900;padding:5px 10px;border-radius:14px;width:auto;margin:0;cursor:pointer;">🚫 Mod-Bann</button>
    <div class="live-mod-menu-wrap">
      <button type="button" id="live-viewer-mod-menu-btn" class="live-mod-toggle-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="live-viewer-mod-menu" onclick="toggleLiveModerationMenu('viewer', event)">🛡️ Moderation ▾</button>
      <div id="live-viewer-mod-menu" class="live-mod-popover hidden" role="menu" aria-label="Moderations-Werkzeuge">
        <button type="button" role="menuitem" class="live-mod-menu-item" onclick="closeLiveModerationMenus(); openMuteModal()"><span>🔇 Chat-Mute</span><span class="live-mod-item-tag">10–60m</span></button>
        <button type="button" role="menuitem" class="live-mod-menu-item" onclick="closeLiveModerationMenus(); openTimeoutModal()"><span>⏳ Timeout</span><span class="live-mod-item-tag">Zuschauer</span></button>
        <button type="button" role="menuitem" class="live-mod-menu-item is-danger" onclick="closeLiveModerationMenus(); openBanModal()"><span>🚫 Bannen</span><span class="live-mod-item-tag">Fall-Nr.</span></button>
      </div>
    </div>
  ` : '';
  chatInputContainer.innerHTML = `
    <div class="live-viewer-actions-bar">
      <button type="button" onclick="openGiftsGalleryModal('${escapeAttr(hostEmail)}')" class="btn" style="background:linear-gradient(135deg,#f59e0b,#ec4899);color:#fff;font-size:10px;font-weight:900;padding:6px 12px;border-radius:16px;border:none;width:auto;margin:0;cursor:pointer;box-shadow:0 4px 12px rgba(245,158,11,0.3);">🎁 Geschenke (2× P)</button>
      <button type="button" onclick="openLiveCheerModal()" class="btn" style="background:linear-gradient(135deg,#ec4899,#8b5cf6);color:#fff;font-size:10px;font-weight:900;padding:6px 12px;border-radius:16px;border:none;width:auto;margin:0;cursor:pointer;box-shadow:0 4px 12px rgba(236,72,153,0.3);">💸 Cheer</button>
      ${modControlsHtml}
    </div>
    <div style="display:flex;gap:4px;width:100%;">
      <input type="text" id="live-chat-input" placeholder="Nachricht in den Chat schreiben..." style="margin:0;font-size:11px;padding:8px 10px;flex:1;" onkeydown="if(event.key==='Enter') sendLiveChatMessage()">
      <button type="button" id="live-chat-send-btn" class="btn" style="width:auto;margin:0;padding:0 12px;font-size:11px;font-weight:800;" onclick="sendLiveChatMessage()">Senden</button>
    </div>`;
  const restoredInput = document.getElementById('live-chat-input');
  if (restoredInput && prevValue) restoredInput.value = prevValue;
  syncViewerChatMuteBannerIfActive();
}

async function refreshChatAndModerationUi() {
  if (!activeStreamId) return;
  renderViewerChatInputBar(activeStreamHostEmail);
  if (activeStreamMode === 'audio') updatePodcastModerationPermission(canCurrentUserModerateStream());
  const chatList = document.getElementById('live-chat-messages');
  if (chatList) { chatList.innerHTML = `<div id="chat-status-msg" style="color:var(--text-muted);text-align:center;padding:10px;font-size:11px;">Chat verbunden 💬</div>`; await loadExistingChatMessages(activeStreamId, true); }
}

function removeInactivityWarningBanner() { document.getElementById('stream-inactivity-warning-banner')?.remove(); }
function showOrUpdateInactivityWarningBanner(remainingSeconds, isHostSession) {
  const playerContainer = document.getElementById('live-stream-player-container') || document.body;
  if (!playerContainer) return;
  const secs = Math.max(1, Math.ceil(remainingSeconds));
  let banner = document.getElementById('stream-inactivity-warning-banner');
  if (!banner) {
    banner = document.createElement('div'); banner.id = 'stream-inactivity-warning-banner'; banner.className = 'live-player-warning-banner'; banner.setAttribute('role', 'alert');
    banner.style.cssText = `position:${playerContainer === document.body ? 'fixed' : 'absolute'};top:62px;left:50%;transform:translateX(-50%);z-index:99999;max-width:92%;background:rgba(146,64,14,0.96);color:#fff;border:2px solid #fbbf24;border-radius:12px;padding:10px 14px;font-size:12px;font-weight:800;box-shadow:0 10px 28px rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;`;
    playerContainer.appendChild(banner);
  }
  const msgText = isHostSession ? `💤 Inaktivität erkannt: Dein Live-Stream wird in <strong>${secs} Sek.</strong> beendet.` : `💤 Inaktivität erkannt: Deine Live-Session wird in <strong>${secs} Sek.</strong> getrennt.`;
  const btnLabel = isHostSession ? 'Ich bin noch aktiv ✓' : 'Weiter zuschauen ✓';
  banner.innerHTML = `<span>${msgText}</span><button type="button" id="stream-inactivity-confirm-btn" style="background:#fbbf24;color:#0f172a;border:none;border-radius:8px;padding:5px 10px;font-size:11px;font-weight:900;cursor:pointer;white-space:nowrap;">${btnLabel}</button>`;
  const confirmBtn = banner.querySelector('#stream-inactivity-confirm-btn');
  if (confirmBtn) confirmBtn.onclick = (e) => { e.stopPropagation(); resetLiveInactivityTimer(); };
}

export function resetLiveInactivityTimer() { lastLiveActivityAt = Date.now(); inactivityWarningShown = false; removeInactivityWarningBanner(); }
function stopLiveInactivityWatch() {
  if (inactivityCheckInterval) { clearInterval(inactivityCheckInterval); inactivityCheckInterval = null; }
  if (inactivityBoundModal && inactivityEventListener) ['pointerdown', 'keydown', 'touchstart', 'input'].forEach((evt) => inactivityBoundModal.removeEventListener(evt, inactivityEventListener, true));
  inactivityBoundModal = null; inactivityEventListener = null; inactivityWarningShown = false; removeInactivityWarningBanner();
}

function startLiveInactivityWatch(streamId, isHostSession) {
  stopLiveInactivityWatch(); inactivityIsHost = Boolean(isHostSession); lastLiveActivityAt = Date.now(); inactivityWarningShown = false;
  const modal = document.getElementById('live-fullscreen-modal');
  if (modal) {
    inactivityBoundModal = modal;
    inactivityEventListener = (event) => {
      if (!activeStreamId) return;
      const target = event?.target;
      if (target instanceof Element && target.closest('#stream-inactivity-warning-banner') && target.id !== 'stream-inactivity-confirm-btn') return;
      resetLiveInactivityTimer();
    };
    ['pointerdown', 'keydown', 'touchstart', 'input'].forEach((evt) => modal.addEventListener(evt, inactivityEventListener, true));
  }
  inactivityCheckInterval = setInterval(async () => {
    if (!activeStreamId || String(activeStreamId) !== String(streamId)) { stopLiveInactivityWatch(); return; }
    const remainingMs = INACTIVITY_TIMEOUT_MS - (Date.now() - lastLiveActivityAt);
    if (remainingMs <= 0) {
      const wasHost = inactivityIsHost; stopLiveInactivityWatch();
      if (wasHost) await runScheduledStreamTermination(String(streamId), 'inactivity');
      else { alert('Deine Live-Stream-Session wurde nach 30 Minuten Inaktivität automatisch getrennt.'); await closeLiveFullscreen(); }
      return;
    }
    if (remainingMs <= INACTIVITY_WARNING_MS) { inactivityWarningShown = true; showOrUpdateInactivityWarningBanner(remainingMs / 1000, inactivityIsHost); }
    else if (inactivityWarningShown) { inactivityWarningShown = false; removeInactivityWarningBanner(); }
  }, 1000);
}

async function awardHostLikePoint(hostEmail) {
  if (!hostEmail || !canPollNetwork()) return;
  try {
    const { data: nextScore } = await _supabase.rpc('award_stream_like_point', { p_host_email: hostEmail });
    if (typeof nextScore === 'number' && state.currentUserEmail && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase()) {
      const sb = document.getElementById('score'); if (sb) sb.textContent = `${nextScore} P`;
      const pb = document.getElementById('points-page-score-badge'); if (pb) pb.textContent = `${nextScore} P`;
    }
  } catch (_err) {}
}

function ensureLiveRankingButtonInLiveTab() {
  ['open-unban-appeal-btn', 'open-streamer-mod-db-btn', 'open-creator-studio-btn', 'open-streamer-ranking-btn', 'start-stream-btn'].forEach((id) => {
    document.getElementById(id)?.remove();
  });
}

export function openStreamerRankingModal() {
  let modal = document.getElementById('streamer-ranking-modal');
  if (!modal) {
    modal = document.createElement('div'); modal.id = 'streamer-ranking-modal'; modal.className = 'hidden';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(9,13,22,0.92);z-index:10050;display:flex;align-items:center;justify-content:center;padding:14px;backdrop-filter:blur(6px);';
    modal.innerHTML = `<div class="container-box" style="width:100%;max-width:520px;max-height:85vh;display:flex;flex-direction:column;overflow:hidden;"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;"><h3 style="font-size:16px;font-weight:900;color:#f59e0b;margin:0;">🎥 Monatliches Streamer-Ranking</h3><button type="button" onclick="closeStreamerRankingModal()" aria-label="Streamer-Ranking schließen" style="background:rgba(255,255,255,0.08);border:1px solid var(--border);color:var(--text);width:30px;height:30px;border-radius:50%;cursor:pointer;font-weight:900;">✕</button></div><p style="font-size:11px;color:var(--text-muted);margin-bottom:10px;line-height:1.4;">Punkte-Regeln: <strong>❤️ Like = 1 P</strong> • <strong>🎁 Geschenk/Cheer = 2× Punkte</strong> • <strong>⭐ Abo = 5.000 P</strong></p><div id="live-modal-streamer-ranking-list" style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px;padding-right:2px;"><p style="font-size:12px;color:var(--text-muted);text-align:center;padding:16px;">Lade Monatsranking...</p></div></div>`;
    modal.addEventListener('click', (e) => { if (e.target === modal) closeStreamerRankingModal(); });
    document.body.appendChild(modal);
  }
  modal.classList.remove('hidden');
  loadMonthlyStreamerRanking(document.getElementById('live-modal-streamer-ranking-list'));
}
export function closeStreamerRankingModal() { document.getElementById('streamer-ranking-modal')?.classList.add('hidden'); }

export async function loadMonthlyStreamerRanking(targetContainer = null) {
  const container = targetContainer || document.getElementById('monthly-streamer-ranking-list') || document.getElementById('live-modal-streamer-ranking-list');
  if (!container) return;
  if (!canPollNetwork()) { container.innerHTML = '<p style="color:var(--text-muted);font-size:12px;">Offline – Monatsranking kann aktuell nicht geladen werden.</p>'; return; }
  const now = new Date(), monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0), monthStartIso = monthStart.toISOString(), monthLabel = now.toLocaleDateString('de-AT', { month: 'long', year: 'numeric' });
  container.innerHTML = `<p style="color:var(--text-muted);font-size:12px;">Berechne Streamer-Ranking (${escapeHtml(monthLabel)})...</p>`;
  try {
    const [{ data: streams }, { data: giftMessages }, { data: subs }, { data: users }] = await Promise.all([
      _supabase.from('live_streams').select('id, host_email, likes_count, viewers_count, created_at').gte('created_at', monthStartIso),
      _supabase.from('live_chat_messages').select('stream_id, message_text, created_at').gte('created_at', monthStartIso).or('message_text.ilike.%🎁%GESENDET%,message_text.ilike.%💸%CHEER%'),
      _supabase.from('channel_subscriptions').select('creator_email, subscriber_email, monthly_points, expires_at'),
      _supabase.from('users').select('email, full_name, username, avatar_url')
    ]);
    const statsByHost = new Map(), streamHostMap = new Map();
    const ensureHostStats = (rawEmail) => {
      const key = String(rawEmail || '').trim().toLowerCase(); if (!key) return null;
      if (!statsByHost.has(key)) statsByHost.set(key, { email: key, likesCount: 0, giftsCount: 0, giftCoins: 0, giftDoublePoints: 0, subsCount: 0, subsPoints: 0, streamsCount: 0, peakViewers: 0, totalPoints: 0 });
      return statsByHost.get(key);
    };
    (streams || []).forEach((s) => {
      if (!s?.host_email) return;
      const hostKey = String(s.host_email).trim().toLowerCase(); if (s.id) streamHostMap.set(String(s.id), hostKey);
      const entry = ensureHostStats(hostKey); if (!entry) return;
      entry.likesCount += Math.max(0, Number(s.likes_count) || 0); entry.streamsCount += 1; entry.peakViewers = Math.max(entry.peakViewers, Number(s.viewers_count) || 0);
    });
    (giftMessages || []).forEach((msg) => {
      const hostKey = streamHostMap.get(String(msg.stream_id)); if (!hostKey) return;
      const entry = ensureHostStats(hostKey); if (!entry) return;
      const costMatch = String(msg.message_text || '').match(/\((\d+)\s*P\)/i), giftCost = costMatch ? Math.max(0, parseInt(costMatch[1], 10) || 0) : 0;
      entry.giftsCount += 1; entry.giftCoins += giftCost; entry.giftDoublePoints += giftCost * 2;
    });
    const monthStartMs = monthStart.getTime(), thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    (subs || []).forEach((sub) => {
      if (!sub?.creator_email) return;
      const expMs = sub.expires_at ? new Date(sub.expires_at).getTime() : 0, estStartMs = expMs ? expMs - thirtyDaysMs : 0;
      if ((expMs && expMs < monthStartMs) || (estStartMs && estStartMs < monthStartMs && expMs < now.getTime())) return;
      const entry = ensureHostStats(sub.creator_email); if (!entry) return;
      entry.subsCount += 1; entry.subsPoints += SUBSCRIPTION_RANKING_POINTS;
    });
    const userLookup = new Map(); (users || []).forEach((u) => { if (u?.email) userLookup.set(String(u.email).toLowerCase(), u); });
    const ranked = Array.from(statsByHost.values()).map((e) => ({ ...e, totalPoints: e.likesCount + e.giftDoublePoints + e.subsPoints })).sort((a, b) => (b.totalPoints !== a.totalPoints ? b.totalPoints - a.totalPoints : b.likesCount !== a.likesCount ? b.likesCount - a.likesCount : b.peakViewers - a.peakViewers));
    if (ranked.length === 0) { container.innerHTML = `<p style="color:var(--text-muted);font-size:12px;">Im ${escapeHtml(monthLabel)} wurden noch keine Streamer-Punkte gesammelt. Starte einen Live-Stream! 🔴</p>`; return; }
    container.innerHTML = `<div style="font-size:10px;font-weight:800;color:var(--text-muted);margin-bottom:4px;">Zeitraum: ${escapeHtml(monthLabel)} • ❤️ 1 P | 🎁/💸 2× Punkte | ⭐ 5.000 P/Abo</div>`;
    ranked.forEach((item, index) => {
      const rank = index + 1, medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
      const user = userLookup.get(item.email), displayName = user?.full_name || user?.username || item.email.split('@')[0], avatar = user?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(item.email)}`, isMe = state.currentUserEmail && state.currentUserEmail.toLowerCase() === item.email;
      const row = document.createElement('div');
      row.style.cssText = `display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:12px;background:${isMe ? 'rgba(245,158,11,0.14)' : 'rgba(255,255,255,0.03)'};border:1px solid ${rank === 1 ? 'rgba(245,158,11,0.5)' : isMe ? 'rgba(245,158,11,0.4)' : 'var(--border)'};cursor:pointer;`;
      row.onclick = () => { if (typeof window.openPublicProfile === 'function') window.openPublicProfile(item.email); };
      row.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;"><div style="display:flex;align-items:center;gap:8px;min-width:0;"><span style="font-size:14px;font-weight:900;min-width:26px;text-align:center;">${medal}</span><img src="${avatar}" alt="${escapeAttr(displayName)}" style="width:32px;height:32px;border-radius:50%;object-fit:cover;border:1px solid var(--border);flex-shrink:0;"><div style="min-width:0;"><div style="font-size:12px;font-weight:800;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(displayName)} ${isMe ? '<span style="color:#f59e0b;font-size:10px;">(Du)</span>' : ''}</div><div style="font-size:10px;color:var(--text-muted);">${item.streamsCount} ${item.streamsCount === 1 ? 'Stream' : 'Streams'} • Peak ${item.peakViewers} 👥</div></div></div><div style="font-size:13px;font-weight:900;color:#f59e0b;white-space:nowrap;">${item.totalPoints.toLocaleString('de-AT')} P</div></div><div style="display:flex;flex-wrap:wrap;gap:6px;font-size:10px;color:var(--text-muted);"><span class="campus-badge">❤️ ${item.likesCount} Likes (${item.likesCount} P)</span><span class="campus-badge accent">🎁 ${item.giftsCount} Geschenke/Cheers (2× = ${item.giftDoublePoints.toLocaleString('de-AT')} P)</span><span class="campus-badge warning">⭐ ${item.subsCount} Abos (${item.subsPoints.toLocaleString('de-AT')} P)</span></div>`;
      container.appendChild(row);
    });
  } catch (err) { console.error('Fehler beim Laden des monatlichen Streamer-Rankings:', err); container.innerHTML = '<p style="color:#ef4444;font-size:12px;">Fehler beim Laden des Monatsrankings.</p>'; }
}

function updateWebRtcBadge(label, isConnected = false) {
  const badge = document.getElementById('webrtc-connection-badge'); if (!badge) return;
  badge.textContent = label; badge.style.background = isConnected ? 'rgba(16,185,129,0.25)' : 'rgba(99,102,241,0.25)';
  badge.style.borderColor = isConnected ? '#10b981' : '#818cf8'; badge.style.color = isConnected ? '#6ee7b7' : '#c7d2fe';
}

function sendWebRtcSignal(payload) { if (!webrtcSignalChannel) return; try { webrtcSignalChannel.send({ type: 'broadcast', event: 'webrtc-signal', payload }); } catch (err) { console.warn('WebRTC Signal-Sendefehler:', err); } }
async function flushPendingIceCandidates(pc, queue) { if (!pc || !pc.remoteDescription || !Array.isArray(queue) || queue.length === 0) return; while (queue.length > 0) { const cand = queue.shift(); try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch (_err) {} } }

function closeHostPeerConnection(viewerId) {
  const pc = hostPeerConnections.get(viewerId);
  if (pc) { try { pc.ontrack = null; pc.onicecandidate = null; pc.onconnectionstatechange = null; pc.close(); } catch (_e) {} hostPeerConnections.delete(viewerId); }
  hostPendingCandidates.delete(viewerId); if (hostPeerConnections.size === 0) state.peerConnection = null;
}

function cleanupAllWebRtcConnections(notifyLeave = false) {
  if (viewerJoinRetryInterval) { clearInterval(viewerJoinRetryInterval); viewerJoinRetryInterval = null; }
  if (notifyLeave && webrtcSignalChannel && myPeerId) sendWebRtcSignal({ type: 'viewer-leave', from: myPeerId });
  if (viewerPeerConnection) { try { viewerPeerConnection.ontrack = null; viewerPeerConnection.onicecandidate = null; viewerPeerConnection.onconnectionstatechange = null; viewerPeerConnection.close(); } catch (_e) {} viewerPeerConnection = null; }
  viewerRemoteStream = null; viewerPendingCandidates = []; viewerTargetHostPeerId = null;
  Array.from(hostPeerConnections.keys()).forEach((vId) => closeHostPeerConnection(vId));
  hostPeerConnections.clear(); hostPendingCandidates.clear();
  if (webrtcSignalChannel) { try { _supabase.removeChannel(webrtcSignalChannel); } catch (_e) {} webrtcSignalChannel = null; }
  state.peerConnection = null; state.liveSignalChannel = null; state.activePeerStreamId = null; state.isStreamingBroadcaster = false; state.broadcasterStream = null;
}

async function createHostPeerForViewer(viewerId) {
  if (!viewerId || !localStream || typeof RTCPeerConnection === 'undefined') return;
  closeHostPeerConnection(viewerId);
  const pc = new RTCPeerConnection({ iceServers: WEBRTC_ICE_SERVERS });
  hostPeerConnections.set(viewerId, pc); hostPendingCandidates.set(viewerId, []); state.peerConnection = pc;
  localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  pc.onicecandidate = (event) => { if (event.candidate) sendWebRtcSignal({ type: 'ice', to: viewerId, from: getOrCreatePeerId(), candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate }); };
  pc.onconnectionstatechange = () => {
    const connState = pc.connectionState, readyLabel = activeStreamMode === 'audio' ? 'Podcast Audio' : 'WebRTC HD';
    if (connState === 'connected') updateWebRtcBadge(`${readyLabel} (${hostPeerConnections.size})`, true);
    else if (connState === 'failed' || connState === 'closed' || connState === 'disconnected') { closeHostPeerConnection(viewerId); updateWebRtcBadge(hostPeerConnections.size > 0 ? `${readyLabel} (${hostPeerConnections.size})` : 'Live bereit', hostPeerConnections.size > 0); }
  };
  try { const offer = await pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false }); await pc.setLocalDescription(offer); sendWebRtcSignal({ type: 'offer', to: viewerId, from: getOrCreatePeerId(), sdp: pc.localDescription }); }
  catch (err) { console.warn('Host WebRTC Offer-Fehler:', err); closeHostPeerConnection(viewerId); }
}

function getActiveViewerMediaElement() {
  return activeStreamMode === 'audio' ? (document.getElementById('active-webrtc-viewer-audio') || document.getElementById('active-webrtc-viewer-video')) : (document.getElementById('active-webrtc-viewer-video') || document.getElementById('active-webrtc-viewer-audio'));
}

function showViewerUnmuteOverlay(viewerMedia) {
  const playerContainer = document.getElementById('live-stream-player-container'); if (!playerContainer || !viewerMedia) return;
  let unmuteBtn = document.getElementById('webrtc-unmute-prompt-btn');
  if (!unmuteBtn) {
    unmuteBtn = document.createElement('button'); unmuteBtn.id = 'webrtc-unmute-prompt-btn'; unmuteBtn.type = 'button';
    unmuteBtn.textContent = activeStreamMode === 'audio' ? '🔊 Podcast-Ton aktivieren' : '🔊 Ton aktivieren';
    unmuteBtn.style.cssText = 'position:absolute;bottom:20px;left:50%;transform:translateX(-50%);z-index:99999;background:rgba(15,23,42,0.9);color:#fff;border:2px solid #818cf8;border-radius:999px;padding:8px 16px;font-size:12px;font-weight:900;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,0.6);';
    unmuteBtn.onclick = (e) => {
      e.stopPropagation(); resetLiveInactivityTimer(); viewerMedia.muted = false; state.isStreamMuted = false; syncPodcastMuteForAllElements(false);
      viewerMedia.play().catch(() => {}); unmuteBtn.remove();
      const toggleBtn = document.getElementById('viewer-mute-toggle-btn'); if (toggleBtn) toggleBtn.textContent = '🔊';
    };
    playerContainer.appendChild(unmuteBtn);
  }
}

function ensureViewerAudioToggleButton() {
  const playerContainer = document.getElementById('live-stream-player-container'); if (!playerContainer) return;
  let toggleBtn = document.getElementById('viewer-mute-toggle-btn');
  if (!toggleBtn) {
    toggleBtn = document.createElement('button'); toggleBtn.id = 'viewer-mute-toggle-btn'; toggleBtn.type = 'button'; toggleBtn.title = 'Stream-Ton umschalten'; toggleBtn.setAttribute('aria-label', 'Stream-Ton umschalten');
    toggleBtn.textContent = state.isStreamMuted ? '🔇' : '🔊';
    toggleBtn.style.cssText = 'position:absolute;bottom:16px;right:16px;z-index:99998;width:38px;height:38px;border-radius:50%;border:1px solid rgba(255,255,255,0.28);background:rgba(15,23,42,0.85);color:#fff;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,0.5);';
    toggleBtn.onclick = (e) => {
      e.stopPropagation(); resetLiveInactivityTimer(); const viewerMedia = getActiveViewerMediaElement(); if (!viewerMedia) return;
      viewerMedia.muted = !viewerMedia.muted; state.isStreamMuted = viewerMedia.muted; syncPodcastMuteForAllElements(viewerMedia.muted);
      toggleBtn.textContent = viewerMedia.muted ? '🔇' : '🔊';
      if (!viewerMedia.muted) document.getElementById('webrtc-unmute-prompt-btn')?.remove();
      viewerMedia.play().catch(() => {});
    };
    playerContainer.appendChild(toggleBtn);
  }
}

function startViewerWebRtcPeer() {
  if (typeof RTCPeerConnection === 'undefined') return null;
  if (viewerPeerConnection) { try { viewerPeerConnection.close(); } catch (_e) {} }
  viewerPendingCandidates = []; viewerRemoteStream = new MediaStream();
  const pc = new RTCPeerConnection({ iceServers: WEBRTC_ICE_SERVERS }); viewerPeerConnection = pc; state.peerConnection = pc;
  pc.ontrack = (event) => {
    const viewerMedia = getActiveViewerMediaElement(), statusMsg = document.getElementById('webrtc-status-msg'); if (!viewerMedia) return;
    if (event.streams && event.streams[0]) viewerRemoteStream = event.streams[0]; else if (event.track) viewerRemoteStream.addTrack(event.track);
    if (viewerMedia.srcObject !== viewerRemoteStream) viewerMedia.srcObject = viewerRemoteStream;
    if (activeStreamMode !== 'audio') viewerMedia.style.display = 'block';
    viewerMedia.muted = Boolean(state.isStreamMuted); if (statusMsg) statusMsg.remove();
    if (viewerJoinRetryInterval) { clearInterval(viewerJoinRetryInterval); viewerJoinRetryInterval = null; }
    ensureViewerAudioToggleButton();
    if (activeStreamMode === 'audio') { setPodcastRemoteStream(viewerRemoteStream); updateWebRtcBadge('Podcast Audio 🎙️', true); } else updateWebRtcBadge('WebRTC HD ⚡', true);
    const playPromise = viewerMedia.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        viewerMedia.muted = true; state.isStreamMuted = true; syncPodcastMuteForAllElements(true); viewerMedia.play().catch(() => {});
        showViewerUnmuteOverlay(viewerMedia); const toggleBtn = document.getElementById('viewer-mute-toggle-btn'); if (toggleBtn) toggleBtn.textContent = '🔇';
      });
    }
  };
  pc.onicecandidate = (event) => { if (event.candidate && viewerTargetHostPeerId) sendWebRtcSignal({ type: 'ice', to: viewerTargetHostPeerId, from: getOrCreatePeerId(), candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate }); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') updateWebRtcBadge(activeStreamMode === 'audio' ? 'Podcast Audio 🎙️' : 'WebRTC HD ⚡', true);
    else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') { updateWebRtcBadge(activeStreamMode === 'audio' ? 'Audio-Verbindung 📡' : 'Fallback-Stream 📡', false); const vv = document.getElementById('active-webrtc-viewer-video'); if (vv && pc.connectionState === 'failed') vv.style.display = 'none'; }
  };
  return pc;
}

function initWebRtcSignaling(streamId, isHost) {
  cleanupAllWebRtcConnections(false);
  if (!streamId || !canPollNetwork()) return;
  const peerId = getOrCreatePeerId(); state.activePeerStreamId = streamId; state.isStreamingBroadcaster = Boolean(isHost); if (isHost) state.broadcasterStream = localStream;
  const channel = _supabase.channel(`live-webrtc-${streamId}`, { config: { broadcast: { self: false } } });
  webrtcSignalChannel = channel; state.liveSignalChannel = channel;
  channel.on('broadcast', { event: 'webrtc-signal' }, async ({ payload }) => {
    if (!payload || !activeStreamId || String(activeStreamId) !== String(streamId)) return;
    if (payload.to && payload.to !== peerId) return;
    if (String(payload.type || '').startsWith('podcast-')) { await handlePodcastSignal(payload); return; }
    if (isHost) {
      if (payload.type === 'viewer-join' && payload.from) { await createHostPeerForViewer(payload.from); return; }
      if (payload.type === 'answer' && payload.from && payload.sdp) { const pc = hostPeerConnections.get(payload.from); if (pc) { try { await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)); await flushPendingIceCandidates(pc, hostPendingCandidates.get(payload.from)); } catch (err) { console.warn('Host setRemoteDescription Fehler:', err); } } return; }
      if (payload.type === 'ice' && payload.from && payload.candidate) { const pc = hostPeerConnections.get(payload.from); if (!pc) return; if (pc.remoteDescription) { try { await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch (_e) {} } else { const q = hostPendingCandidates.get(payload.from) || []; q.push(payload.candidate); hostPendingCandidates.set(payload.from, q); } return; }
      if (payload.type === 'viewer-leave' && payload.from) { closeHostPeerConnection(payload.from); return; }
    } else {
      if (payload.type === 'moderator-updated') { if (Array.isArray(payload.moderators)) syncModeratorsFromBroadcast(activeStreamHostEmail, payload.moderators); else await loadStreamModerators(activeStreamHostEmail); await refreshChatAndModerationUi(); return; }
      if (payload.type === 'user-mute') { const myEmail = String(state.currentUserEmail || '').trim().toLowerCase(), target = String(payload.targetEmail || payload.target_email || '').toLowerCase(); if (myEmail && target === myEmail) applyViewerChatMuteUi({ ...payload, action_type: 'mute', target_email: target, host_email: payload.host_email || payload.hostEmail || activeStreamHostEmail, stream_id: payload.stream_id || payload.streamId || String(streamId) }); return; }
      if (payload.type === 'user-timeout' || payload.type === 'user-ban') { const myEmail = String(state.currentUserEmail || '').trim().toLowerCase(), target = String(payload.targetEmail || payload.target_email || '').toLowerCase(); if (myEmail && target === myEmail) await handleViewerSanctioned({ ...payload, action_type: payload.action_type || (payload.type === 'user-ban' ? 'ban' : 'timeout'), target_email: target, host_email: payload.host_email || payload.hostEmail || activeStreamHostEmail, stream_id: payload.stream_id || payload.streamId || String(streamId) }); return; }
      if (payload.type === 'stream-ended') { await handleActiveStreamEnded(streamId, payload.reason || 'host'); return; }
      if (payload.type === 'host-ready' && payload.from) { viewerTargetHostPeerId = payload.from; sendWebRtcSignal({ type: 'viewer-join', to: payload.from, from: peerId }); return; }
      if (payload.type === 'offer' && payload.from && payload.sdp) {
        viewerTargetHostPeerId = payload.from; const pc = startViewerWebRtcPeer(); if (!pc) return;
        try { await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)); await flushPendingIceCandidates(pc, viewerPendingCandidates); const answer = await pc.createAnswer(); await pc.setLocalDescription(answer); sendWebRtcSignal({ type: 'answer', to: payload.from, from: peerId, sdp: pc.localDescription }); } catch (err) { console.warn('Viewer WebRTC Answer-Fehler:', err); }
        return;
      }
      if (payload.type === 'ice' && payload.candidate) { const pc = viewerPeerConnection; if (!pc) return; if (pc.remoteDescription) { try { await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch (_e) {} } else viewerPendingCandidates.push(payload.candidate); }
    }
  });
  channel.subscribe((status) => {
    if (status !== 'SUBSCRIBED') return;
    if (isHost) { updateWebRtcBadge(activeStreamMode === 'audio' ? 'Podcast Audio bereit 🎙️' : 'WebRTC bereit 📡', true); sendWebRtcSignal({ type: 'host-ready', from: peerId }); }
    else {
      updateWebRtcBadge(activeStreamMode === 'audio' ? 'Verbinde Audio...' : 'Verbinde WebRTC...', false); sendWebRtcSignal({ type: 'viewer-join', from: peerId });
      let retryCount = 0; if (viewerJoinRetryInterval) clearInterval(viewerJoinRetryInterval);
      viewerJoinRetryInterval = setInterval(() => {
        retryCount += 1; const viewerMedia = getActiveViewerMediaElement();
        if (Boolean(viewerMedia && viewerMedia.srcObject && (activeStreamMode === 'audio' || viewerMedia.style.display === 'block')) || retryCount > 5 || !activeStreamId) { clearInterval(viewerJoinRetryInterval); viewerJoinRetryInterval = null; return; }
        sendWebRtcSignal({ type: 'viewer-join', from: peerId });
      }, 3500);
    }
  });
}

function subscribeToActiveStreamStatus(streamId) {
  if (streamStatusChannel) { try { _supabase.removeChannel(streamStatusChannel); } catch (_e) {} streamStatusChannel = null; }
  if (!streamId || !canPollNetwork()) return;
  streamStatusChannel = _supabase.channel(`live-stream-status-${streamId}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_streams', filter: `id=eq.${streamId}` }, async (payload) => {
      const updated = payload?.new; if (!updated || !activeStreamId || String(activeStreamId) !== String(streamId)) return;
      const isHost = Boolean(state.currentUserEmail) && Boolean(updated.host_email) && state.currentUserEmail.toLowerCase() === updated.host_email.toLowerCase();
      if (!isHost && isStreamEnded(updated, Date.now())) { await handleActiveStreamEnded(streamId, 'host'); return; }
      const vSpan = document.getElementById('live-viewer-count'); if (vSpan && updated.viewers_count !== undefined) vSpan.textContent = Math.max(1, Number(updated.viewers_count) || 1);
      const lSpan = document.getElementById('live-likes-count-num'); if (lSpan && updated.likes_count !== undefined) lSpan.textContent = updated.likes_count || 0;
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'live_streams', filter: `id=eq.${streamId}` }, async () => { if (activeStreamId && String(activeStreamId) === String(streamId)) await handleActiveStreamEnded(streamId, 'host'); })
    .subscribe();
}

function showStreamRedirectOverlay(nextStream, reason = 'host') {
  const playerContainer = document.getElementById('live-stream-player-container'); if (!playerContainer || !nextStream) return;
  document.getElementById('stream-redirect-overlay')?.remove(); if (redirectToastTimer) { clearTimeout(redirectToastTimer); redirectToastTimer = null; }
  const hostLabel = nextStream.host_email ? `@${nextStream.host_email.split('@')[0]}` : 'nächstem Streamer', titleLabel = nextStream.title || nextStream.category || 'Live-Stream';
  const reasonPrefix = reason === 'already-ended' ? '⏹️ Dieser Stream war bereits beendet' : '⏹️ Vorheriger Stream wurde beendet';
  const banner = document.createElement('div'); banner.id = 'stream-redirect-overlay'; banner.setAttribute('role', 'status');
  banner.style.cssText = 'position:absolute;top:62px;left:50%;transform:translateX(-50%);z-index:99999;max-width:92%;background:rgba(15,23,42,0.94);color:#fff;border:2px solid #818cf8;border-radius:14px;padding:10px 16px;font-size:12px;font-weight:800;box-shadow:0 12px 30px rgba(0,0,0,0.7);display:flex;align-items:center;gap:10px;backdrop-filter:blur(8px);';
  banner.innerHTML = `<span>${reasonPrefix} • Weitergeleitet zu <strong>${escapeHtml(hostLabel)}</strong> (${escapeHtml(titleLabel)}) 🚀</span><button type="button" onclick="this.parentElement.remove()" aria-label="Hinweis schließen" style="background:rgba(255,255,255,0.14);border:none;color:#fff;border-radius:6px;padding:3px 8px;font-size:11px;font-weight:900;cursor:pointer;">✕</button>`;
  playerContainer.appendChild(banner);
  redirectToastTimer = setTimeout(() => { banner.remove(); redirectToastTimer = null; }, 4500);
}

function cleanupResourcesBeforeStreamSwitch() {
  closeLiveModerationMenus();
  if (viewerInterval) { clearInterval(viewerInterval); viewerInterval = null; }
  if (chatPollInterval) { clearInterval(chatPollInterval); chatPollInterval = null; }
  if (framePollInterval) { clearInterval(framePollInterval); framePollInterval = null; }
  isFetchingFrame = false;
  if (chatChannel) { try { _supabase.removeChannel(chatChannel); } catch (_e) {} chatChannel = null; }
  if (streamStatusChannel) { try { _supabase.removeChannel(streamStatusChannel); } catch (_e) {} streamStatusChannel = null; }
  unsubscribeFromStreamModerations(); unsubscribeFromStreamModerators(); cleanupPodcastRoom(); stopLiveInactivityWatch(); clearViewerChatMuteUi(); cleanupAllWebRtcConnections(true);
  ['stream-15min-warning-banner', 'webrtc-unmute-prompt-btn', 'viewer-mute-toggle-btn', 'stream-redirect-overlay'].forEach((id) => document.getElementById(id)?.remove());
}

async function handleActiveStreamEnded(endedId, reason = 'host') {
  if (!endedId || !activeStreamId || String(activeStreamId) !== String(endedId) || isRedirectingAfterEnd) return;
  isRedirectingAfterEnd = true; endedStreamIds.add(String(endedId));
  try { await redirectViewerToNextLiveStream(String(endedId), reason); } finally { isRedirectingAfterEnd = false; }
}

window.toggleHostMicrophone = function() {
  resetLiveInactivityTimer(); if (!localStream) return;
  isHostMicMuted = !isHostMicMuted; localStream.getAudioTracks().forEach((t) => { t.enabled = !isHostMicMuted; });
  if (activeStreamMode === 'audio') setPodcastHostMicState(isHostMicMuted);
  const micBtn = document.getElementById('host-mic-toggle-btn');
  if (micBtn) { micBtn.textContent = isHostMicMuted ? '🔇 Mikro aus' : '🎤 Mikro an'; micBtn.style.background = isHostMicMuted ? 'rgba(239,68,68,0.25)' : 'rgba(255,255,255,0.1)'; }
};
window.toggleHostCamera = function() {
  resetLiveInactivityTimer(); if (!localStream || activeStreamMode === 'audio') return;
  isHostCamHidden = !isHostCamHidden; localStream.getVideoTracks().forEach((t) => { t.enabled = !isHostCamHidden; });
  const camBtn = document.getElementById('host-cam-toggle-btn');
  if (camBtn) { camBtn.textContent = isHostCamHidden ? '🚫 Kamera aus' : '📷 Kamera an'; camBtn.style.background = isHostCamHidden ? 'rgba(239,68,68,0.25)' : 'rgba(255,255,255,0.1)'; }
};
window.switchHostCamera = async function() {
  resetLiveInactivityTimer(); if (!localStream || activeStreamMode === 'audio' || !navigator.mediaDevices?.getUserMedia) return;
  const nextFacing = currentCameraFacingMode === 'user' ? 'environment' : 'user';
  try {
    const newVideoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    const newVideoTrack = newVideoStream.getVideoTracks()[0]; if (!newVideoTrack) return;
    currentCameraFacingMode = nextFacing; newVideoTrack.enabled = !isHostCamHidden;
    localStream.getVideoTracks().forEach((t) => { localStream.removeTrack(t); t.stop(); }); localStream.addTrack(newVideoTrack);
    const hostVidEl = document.getElementById('active-web-rtc-video'); if (hostVidEl) { hostVidEl.srcObject = localStream; hostVidEl.play().catch(() => {}); }
    for (const pc of hostPeerConnections.values()) { const vs = pc.getSenders().find((s) => s.track && s.track.kind === 'video'); if (vs) await vs.replaceTrack(newVideoTrack); }
  } catch (err) { console.warn('Kamera-Wechsel nicht unterstützt:', err); alert('Kamera konnte auf diesem Gerät nicht gewechselt werden.'); }
};

function applyStreamFrameToViewer(frameSrc) {
  if (activeStreamMode === 'audio' || !frameSrc || typeof frameSrc !== 'string' || !frameSrc.startsWith('data:image/')) return;
  const imgEl = document.getElementById('active-stream-image-view'), statusMsg = document.getElementById('webrtc-status-msg');
  if (imgEl) { imgEl.style.display = 'block'; imgEl.src = frameSrc; }
  if (statusMsg) statusMsg.remove();
}

function isStreamEnded(stream, nowMs = Date.now()) {
  if (!stream) return false;
  const sId = stream.id ? String(stream.id) : '';
  if ((sId && endedStreamIds.has(sId)) || stream.is_ended === true || stream.status === 'ended' || stream.stream_url === 'ended') return true;
  if (stream.expires_at) { const expMs = new Date(stream.expires_at).getTime(); if (Number.isFinite(expMs) && expMs <= nowMs) return true; }
  return false;
}

function showFifteenMinuteWarningBanner() {
  const playerContainer = document.getElementById('live-stream-player-container') || document.body;
  if (!playerContainer || document.getElementById('stream-15min-warning-banner')) return;
  const banner = document.createElement('div'); banner.id = 'stream-15min-warning-banner'; banner.className = 'live-player-warning-banner';
  banner.style.cssText = `position:${playerContainer === document.body ? 'fixed' : 'absolute'};top:64px;left:50%;transform:translateX(-50%);z-index:99999;max-width:92%;background:rgba(127,29,29,0.96);color:#fff;border:2px solid #fca5a5;border-radius:12px;padding:10px 16px;font-size:12px;font-weight:800;box-shadow:0 10px 28px rgba(0,0,0,0.65);display:flex;align-items:center;gap:10px;`;
  banner.innerHTML = `<span>⏳ Hinweis: Dein Stream wird in <strong>15 Minuten</strong> automatisch beendet (max. 12 Stunden Laufzeit).</span><button type="button" onclick="this.parentElement.remove()" style="background:rgba(255,255,255,0.18);border:none;color:#fff;border-radius:6px;padding:3px 8px;font-size:11px;font-weight:900;cursor:pointer;">OK</button>`;
  playerContainer.appendChild(banner);
}

function startHostStreamDurationWatch(streamId, expiresAtIso) {
  if (streamLimitCheckInterval) { clearInterval(streamLimitCheckInterval); streamLimitCheckInterval = null; }
  const expMs = expiresAtIso ? new Date(expiresAtIso).getTime() : (Date.now() + MAX_STREAM_DURATION_MS);
  if (!Number.isFinite(expMs)) return;
  activeStreamExpiresAtMs = expMs;
  const checkRemaining = async () => {
    if (!activeStreamId || String(activeStreamId) !== String(streamId)) return;
    const remainingMs = activeStreamExpiresAtMs - Date.now();
    if (remainingMs <= WARNING_BEFORE_END_MS && remainingMs > 0 && warningShownForStreamId !== String(streamId)) { warningShownForStreamId = String(streamId); showFifteenMinuteWarningBanner(); }
    if (remainingMs <= 0) { if (streamLimitCheckInterval) { clearInterval(streamLimitCheckInterval); streamLimitCheckInterval = null; } await runScheduledStreamTermination(String(streamId), 'duration'); }
  };
  checkRemaining(); streamLimitCheckInterval = setInterval(checkRemaining, 5000);
}

async function runScheduledStreamTermination(streamIdToEnd, reason = 'duration') {
  if (!streamIdToEnd) return;
  if (broadcastInterval) clearInterval(broadcastInterval);
  if (framePollInterval) clearInterval(framePollInterval);
  if (gridPollInterval) clearInterval(gridPollInterval);
  isFetchingFrame = false; endedStreamIds.add(streamIdToEnd);
  document.getElementById('stream-15min-warning-banner')?.remove(); stopLiveInactivityWatch();
  sendWebRtcSignal({ type: 'stream-ended', streamId: streamIdToEnd, reason });
  const cardEl = document.getElementById('live-streams-list')?.querySelector(`[data-stream-id="${streamIdToEnd}"]`);
  if (cardEl) markCardAsEnded(cardEl, { id: streamIdToEnd }, { followedSet: new Set(), avatarMap: {}, isMobileDevice: (window.innerWidth <= 768) || (navigator.maxTouchPoints > 0) });
  if (canPollNetwork()) {
    try { const nowIso = new Date().toISOString(); const { error: updErr } = await _supabase.from('live_streams').update({ status: 'ended', stream_url: 'ended', expires_at: nowIso }).eq('id', streamIdToEnd); if (updErr) await _supabase.from('live_streams').update({ expires_at: nowIso }).eq('id', streamIdToEnd); } catch (err) {}
  }
  alert(reason === 'inactivity' ? 'Dein Live-Stream wurde nach 30 Minuten Inaktivität automatisch beendet.' : 'Die maximale Stream-Dauer von 12 Stunden ist erreicht. Dein Stream wurde automatisch beendet.');
  await closeLiveFullscreen();
}

function getAudioContext() { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; if (!audioCtx) audioCtx = new AC(); if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {}); return audioCtx; }
function findGiftByText(giftText) {
  if (!giftText) return campusGifts[0];
  const normalized = giftText.toLowerCase();
  return campusGifts.find(g => normalized.includes(g.name.toLowerCase())) || campusGifts.find(g => { const emoji = g.name.split(' ').pop(); return emoji && normalized.includes(emoji); }) || campusGifts[0];
}
export function playGiftSound(giftOrId) {
  const ctx = getAudioContext(); if (!ctx) return;
  const giftId = typeof giftOrId === 'object' && giftOrId !== null ? giftOrId.id : Number(giftOrId) || 1, profile = giftSoundProfiles[giftId] || giftSoundProfiles[1], now = ctx.currentTime;
  profile.notes.forEach((freq, idx) => {
    const osc = ctx.createOscillator(), gainNode = ctx.createGain(), startAt = now + idx * profile.step, endAt = startAt + profile.dur;
    osc.type = profile.type; osc.frequency.setValueAtTime(freq, startAt);
    gainNode.gain.setValueAtTime(0.0001, startAt); gainNode.gain.exponentialRampToValueAtTime(profile.gain, startAt + 0.02); gainNode.gain.exponentialRampToValueAtTime(0.0001, endAt);
    osc.connect(gainNode); gainNode.connect(ctx.destination); osc.start(startAt); osc.stop(endAt + 0.02);
  });
}

function ensureGiftAndDesktopStyles() {
  if (!document.getElementById('live-gift-anim-styles')) {
    const s = document.createElement('style'); s.id = 'live-gift-anim-styles';
    s.textContent = `@keyframes liveGiftBannerPop{0%{transform:translate(-50%,28px) scale(0.75);opacity:0}8%{transform:translate(-50%,0) scale(1.06);opacity:1}14%{transform:translate(-50%,0) scale(1);opacity:1}88%{transform:translate(-50%,-10px) scale(1);opacity:1}100%{transform:translate(-50%,-32px) scale(0.92);opacity:0}}@keyframes liveGiftEmojiBurst{0%{transform:translateY(0) scale(0.5) rotate(-10deg);opacity:0}12%{opacity:1;transform:translateY(-25px) scale(1.25) rotate(8deg)}100%{transform:translateY(-240px) scale(1.55) rotate(-14deg);opacity:0}}`;
    document.head.appendChild(s);
  }
  if (!document.getElementById('live-top-overlay-responsive-styles')) {
    const s = document.createElement('style'); s.id = 'live-top-overlay-responsive-styles';
    s.textContent = `#live-top-overlay-bar.live-top-overlay-bar{position:absolute;top:16px;left:16px;right:16px;min-height:34px;display:flex;align-items:center;justify-content:space-between;gap:8px;z-index:99999;pointer-events:none}#live-top-overlay-bar .live-top-bar-left{display:inline-flex;align-items:center;gap:6px;pointer-events:auto;min-width:0;flex-wrap:wrap}#live-top-overlay-bar .live-top-bar-right{display:inline-flex;align-items:center;gap:6px;pointer-events:auto;flex-shrink:0}#live-top-overlay-bar #live-likes-counter-badge{pointer-events:auto;position:absolute;left:50%;transform:translateX(-50%);height:32px;background:rgba(15,23,42,0.85);border:2px solid #ec4899;color:#fff;padding:0 14px;border-radius:20px;font-size:12px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;gap:5px;cursor:pointer;box-shadow:0 4px 15px rgba(0,0,0,0.5);white-space:nowrap}@media (max-width:767px){#live-top-overlay-bar.live-top-overlay-bar{top:10px;left:10px;right:10px;flex-wrap:wrap;align-items:flex-start;gap:6px}#live-top-overlay-bar .live-top-bar-left{flex:1 1 auto;gap:5px}#live-top-overlay-bar #live-likes-counter-badge{position:static;transform:none;height:30px;padding:0 10px;font-size:11px}#live-top-overlay-bar .live-abo-btn{height:30px !important;padding:0 10px !important;font-size:10px !important}#live-top-overlay-bar #webrtc-connection-badge{height:24px !important;padding:0 8px !important;font-size:9px !important}#live-top-overlay-bar #guaranteed-live-viewer-badge{height:30px !important;padding:0 10px !important;font-size:11px !important}.live-player-warning-banner{top:88px !important;font-size:11px !important;padding:8px 12px !important}}@media (max-width:420px){#live-top-overlay-bar .live-viewers-label{display:none}#live-top-overlay-bar .live-abo-period{display:none}}`;
    document.head.appendChild(s);
  }
  if (!document.getElementById('live-rubber-stamp-styles')) {
    const s = document.createElement('style'); s.id = 'live-rubber-stamp-styles';
    s.textContent = `.rubber-stamp-ended{position:relative;display:inline-block;padding:8px 22px;color:#ef233c;font-family:'Impact','Arial Black','Stencil',sans-serif;font-size:28px;font-weight:900;letter-spacing:3px;text-transform:none;transform:rotate(-11deg);border:3px solid #ef233c;border-radius:5px;background:rgba(15,23,42,0.72);box-shadow:inset 0 0 0 2px rgba(239,35,60,0.45),0 6px 18px rgba(0,0,0,0.55);filter:url(#rubber-stamp-distress);user-select:none;pointer-events:none}.rubber-stamp-ended::after{content:'';position:absolute;inset:0;background:repeating-linear-gradient(90deg,transparent 0px,transparent 11px,rgba(15,23,42,0.55) 11px,rgba(15,23,42,0.55) 13px);pointer-events:none}`;
    document.head.appendChild(s);
  }
  if (!document.getElementById('rubber-stamp-svg-filter')) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = 'rubber-stamp-svg-filter'; svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute';
    svg.innerHTML = `<defs><filter id="rubber-stamp-distress" x="-15%" y="-15%" width="130%" height="130%"><feTurbulence type="fractalNoise" baseFrequency="0.14" numOctaves="3" seed="7" result="noise"/><feDisplacementMap in="SourceGraphic" in2="noise" scale="3.2" xChannelSelector="R" yChannelSelector="G"/></filter></defs>`;
    document.body.appendChild(svg);
  }
  if (!document.getElementById('live-desktop-left-chat-styles')) {
    const s = document.createElement('style'); s.id = 'live-desktop-left-chat-styles';
    s.textContent = `#desktop-chat-reopen-btn{display:none}@media (min-width:768px){#live-fullscreen-modal.desktop-left-chat-active.chat-is-collapsed #desktop-chat-reopen-btn{display:inline-flex !important;position:fixed !important;top:146px !important;left:16px !important;z-index:100080 !important;align-items:center;gap:6px;background:rgba(15,23,42,0.92);color:#fff;border:1px solid rgba(255,255,255,0.3);border-radius:12px;padding:8px 14px;font-size:12px;font-weight:900;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,0.65);backdrop-filter:none}}`;
    document.head.appendChild(s);
  }
}

function findDesktopChatContainer(modal) {
  if (!modal) return null;
  const chatMessagesEl = modal.querySelector('#live-chat-messages') || document.getElementById('live-chat-messages');
  const chatInputContainer = modal.querySelector('#live-chat-input-container') || document.getElementById('live-chat-input-container');
  const playerContainer = modal.querySelector('#live-stream-player-container') || document.getElementById('live-stream-player-container');
  let candidate = chatMessagesEl?.closest('[id*="chat"]') || chatInputContainer?.closest('[id*="chat"]') || chatMessagesEl?.parentElement || chatInputContainer?.parentElement || null;
  while (candidate && candidate !== modal) {
    const containsPlayer = playerContainer ? candidate.contains(playerContainer) : false;
    if (!containsPlayer && Boolean(chatMessagesEl || chatInputContainer) && candidate.parentElement === modal) return candidate;
    if (!containsPlayer && candidate.parentElement && candidate.parentElement !== document.body && playerContainer && candidate.parentElement.contains(playerContainer)) return candidate;
    candidate = candidate.parentElement;
  }
  return chatMessagesEl?.parentElement || chatInputContainer?.parentElement || null;
}

function syncDesktopChatBarState() {
  const pct = Math.round(desktopChatOpacity * 100), lbl = document.getElementById('live-chat-opacity-label'), sl = document.getElementById('live-chat-opacity-slider');
  if (lbl) lbl.textContent = `${pct}%`;
  if (sl && document.activeElement !== sl) sl.value = String(pct);
}

function applyDesktopChatLayout() {
  ensureGiftAndDesktopStyles();
  const modal = document.getElementById('live-fullscreen-modal'); if (!modal) return;
  const chatPanel = findDesktopChatContainer(modal), chatMessagesEl = modal.querySelector('#live-chat-messages') || document.getElementById('live-chat-messages'), chatInputContainer = modal.querySelector('#live-chat-input-container') || document.getElementById('live-chat-input-container');
  let reopenBtn = document.getElementById('desktop-chat-reopen-btn');
  if (!reopenBtn) { reopenBtn = document.createElement('button'); reopenBtn.id = 'desktop-chat-reopen-btn'; reopenBtn.type = 'button'; reopenBtn.textContent = '💬 Chat ausklappen'; reopenBtn.onclick = () => toggleDesktopLiveChatCollapse(false); modal.appendChild(reopenBtn); }
  if (window.innerWidth >= 768 && chatPanel) {
    modal.classList.add('desktop-left-chat-active'); modal.classList.toggle('chat-is-collapsed', desktopChatCollapsed);
    const alpha = desktopChatOpacity, panelBg = `rgba(15,23,42,${alpha})`, headerBg = `rgba(15,23,42,${Math.min(1, alpha + 0.15)})`;
    if (desktopChatCollapsed) { chatPanel.style.setProperty('display', 'none', 'important'); }
    else {
      [['position', 'fixed'], ['top', '146px'], ['left', '16px'], ['bottom', '16px'], ['right', 'auto'], ['width', '330px'], ['max-width', 'calc(100vw - 32px)'], ['height', 'calc(100vh - 162px)'], ['max-height', 'calc(100vh - 162px)'], ['z-index', '100060'], ['display', 'flex'], ['flex-direction', 'column'], ['overflow', 'hidden'], ['background', panelBg], ['background-color', panelBg], ['border', '1px solid rgba(255,255,255,0.2)'], ['border-radius', '16px'], ['box-shadow', '0 14px 36px rgba(0,0,0,0.55)'], ['backdrop-filter', 'none']].forEach(([k, v]) => chatPanel.style.setProperty(k, v, 'important'));
    }
    let controlsBar = document.getElementById('desktop-chat-controls-bar'); const pct = Math.round(desktopChatOpacity * 100);
    if (!controlsBar) { controlsBar = document.createElement('div'); controlsBar.id = 'desktop-chat-controls-bar'; }
    if (controlsBar.parentElement !== chatPanel) chatPanel.prepend(controlsBar);
    controlsBar.style.cssText = `display:flex !important;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid rgba(255,255,255,0.16);flex-shrink:0;position:relative;z-index:100075;background:${headerBg};backdrop-filter:none;`;
    controlsBar.innerHTML = `<button type="button" onclick="toggleDesktopLiveChatCollapse(true)" style="background:rgba(236,72,153,0.25);border:1px solid rgba(236,72,153,0.65);color:#fff;font-size:11px;font-weight:900;padding:5px 10px;border-radius:8px;cursor:pointer;white-space:nowrap;">➖ Einklappen</button><div style="display:flex;align-items:center;gap:6px;flex:1;justify-content:flex-end;"><span style="font-size:10px;font-weight:800;color:#f8fafc;white-space:nowrap;">Transparenz: <strong id="live-chat-opacity-label">${pct}%</strong></span><input type="range" id="live-chat-opacity-slider" min="15" max="100" step="5" value="${pct}" oninput="setDesktopLiveChatOpacity(this.value)" onchange="setDesktopLiveChatOpacity(this.value)" style="width:82px;margin:0;padding:0;accent-color:#ec4899;cursor:pointer;"></div>`;
    syncDesktopChatBarState();
    if (chatMessagesEl) [['flex', '1'], ['height', 'auto'], ['min-height', '120px'], ['max-height', 'none'], ['background', 'transparent'], ['background-color', 'transparent'], ['backdrop-filter', 'none']].forEach(([k, v]) => chatMessagesEl.style.setProperty(k, v, 'important'));
    if (chatInputContainer) [['background', headerBg], ['background-color', headerBg], ['backdrop-filter', 'none'], ['flex-shrink', '0']].forEach(([k, v]) => chatInputContainer.style.setProperty(k, v, 'important'));
  } else {
    modal.classList.remove('desktop-left-chat-active', 'chat-is-collapsed'); document.getElementById('desktop-chat-controls-bar')?.remove();
    if (chatPanel) ['position', 'top', 'left', 'bottom', 'right', 'width', 'max-width', 'height', 'max-height', 'z-index', 'display', 'flex-direction', 'overflow', 'background', 'background-color', 'border', 'border-radius', 'box-shadow', 'backdrop-filter'].forEach(p => chatPanel.style.removeProperty(p));
    if (chatMessagesEl) ['flex', 'height', 'min-height', 'max-height', 'background', 'background-color', 'backdrop-filter'].forEach(p => chatMessagesEl.style.removeProperty(p));
    if (chatInputContainer) ['background', 'background-color', 'backdrop-filter', 'flex-shrink'].forEach(p => chatInputContainer.style.removeProperty(p));
  }
}

window.toggleDesktopLiveChatCollapse = function(forceCollapse = null) { resetLiveInactivityTimer(); desktopChatCollapsed = typeof forceCollapse === 'boolean' ? forceCollapse : !desktopChatCollapsed; applyDesktopChatLayout(); };
window.setDesktopLiveChatOpacity = function(percentValue) {
  resetLiveInactivityTimer(); const parsed = Number(percentValue), num = Number.isFinite(parsed) ? Math.max(15, Math.min(100, parsed)) : 60;
  desktopChatOpacity = num / 100; syncDesktopChatBarState();
  const modal = document.getElementById('live-fullscreen-modal'), chatPanel = findDesktopChatContainer(modal), controlsBar = document.getElementById('desktop-chat-controls-bar'), chatInputContainer = modal?.querySelector('#live-chat-input-container') || document.getElementById('live-chat-input-container');
  const panelBg = `rgba(15,23,42,${desktopChatOpacity})`, headerBg = `rgba(15,23,42,${Math.min(1, desktopChatOpacity + 0.15)})`;
  if (chatPanel && window.innerWidth >= 768) { chatPanel.style.setProperty('background', panelBg, 'important'); chatPanel.style.setProperty('background-color', panelBg, 'important'); chatPanel.style.setProperty('backdrop-filter', 'none', 'important'); }
  if (controlsBar) { controlsBar.style.background = headerBg; controlsBar.style.backdropFilter = 'none'; }
  if (chatInputContainer && window.innerWidth >= 768) { chatInputContainer.style.setProperty('background', headerBg, 'important'); chatInputContainer.style.setProperty('background-color', headerBg, 'important'); chatInputContainer.style.setProperty('backdrop-filter', 'none', 'important'); }
};
window.addEventListener('resize', () => { if (activeStreamId) applyDesktopChatLayout(); });

export function playLiveGiftAnimation(giftText, senderLabel = 'Jemand', giftObj = null) {
  const playerContainer = document.getElementById('live-stream-player-container'); if (!playerContainer) return;
  ensureGiftAndDesktopStyles(); playGiftSound(giftObj || findGiftByText(giftText));
  const cleanSender = senderLabel.includes('@') ? senderLabel.split('@')[0] : senderLabel, emojiMatch = giftText.match(/(\p{Extended_Pictographic})/gu), giftEmoji = emojiMatch?.length ? emojiMatch[emojiMatch.length - 1] : '🎁', shortLabel = giftText.replace(/^🎁\s*HAT\s+/i, '').replace(/\s*GESENDET!.*$/i, '').trim(), dur = 5200;
  const banner = document.createElement('div');
  banner.style.cssText = `position:absolute;bottom:28px;left:50%;transform:translate(-50%,0);z-index:99998;pointer-events:none;background:linear-gradient(135deg,rgba(245,158,11,0.95),rgba(236,72,153,0.95));color:#fff;padding:11px 20px;border-radius:999px;font-size:12px;font-weight:900;letter-spacing:0.3px;box-shadow:0 10px 30px rgba(236,72,153,0.55);border:2px solid rgba(255,255,255,0.45);white-space:nowrap;animation:liveGiftBannerPop ${dur}ms cubic-bezier(0.22,1,0.36,1) forwards;`;
  banner.innerHTML = `${giftEmoji} <strong>${escapeHtml(cleanSender)}</strong> sendet <strong>${escapeHtml(shortLabel || giftText)}</strong> ✨`;
  playerContainer.appendChild(banner); setTimeout(() => banner.remove(), dur + 150);
  for (let i = 0; i < 12; i++) {
    const burst = document.createElement('div'), offsetX = 15 + Math.random() * 70, delayMs = i * 320;
    burst.textContent = i % 2 === 0 ? giftEmoji : '✨';
    burst.style.cssText = `position:absolute;left:${offsetX}%;bottom:52px;font-size:${24 + Math.floor(Math.random() * 14)}px;z-index:99997;pointer-events:none;animation:liveGiftEmojiBurst 2.4s ease-out ${delayMs}ms forwards;`;
    playerContainer.appendChild(burst); setTimeout(() => burst.remove(), 2550 + delayMs);
  }
}

function triggerGiftAnimationIfNeeded(msg) {
  if (!msg?.message_text) return;
  if (!(msg.message_text.includes('🎁') && msg.message_text.includes('GESENDET')) && !(msg.message_text.includes('💸') && msg.message_text.includes('CHEER'))) return;
  const msgKey = String(msg.id || `${msg.sender_email}_${msg.message_text}_${msg.created_at}`);
  if (animatedGiftMsgIds.has(msgKey)) return;
  animatedGiftMsgIds.add(msgKey); playLiveGiftAnimation(msg.message_text, msg.sender_email || 'Jemand');
}

export async function handlePreLiveCheck(preferredMode = 'video') {
  if (!state.currentUserEmail) { alert('Bitte logge dich zuerst ein, um einen Live-Stream oder Podcast-Raum zu starten!'); return; }
  if (!canPollNetwork()) { renderOfflineBanner(true); alert('Du bist aktuell offline. Bitte verbinde dich mit dem Internet, um einen Live-Stream zu starten.'); return; }
  isHostMicMuted = false; isHostCamHidden = false; currentCameraFacingMode = 'user';
  selectedStreamMode = preferredMode === 'audio' ? 'audio' : 'video';
  if (selectedStreamMode === 'audio') {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (audioErr) {
      console.warn('Mikrofon-Zugriff verweigert:', audioErr);
      alert('Für einen Podcast-Raum wird Zugriff auf dein Mikrofon benötigt.');
      return;
    }
  } else {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (videoErr) {
      console.warn('Kamera nicht verfügbar, versuche Audio-Only Fallback für Podcast-Raum:', videoErr);
      try { localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); selectedStreamMode = 'audio'; }
      catch (audioErr) { console.warn('Mikrofon-Zugriff verweigert:', audioErr); alert('Für Video-Live werden Kamera & Mikrofon benötigt, für einen Podcast-Raum mindestens das Mikrofon.'); return; }
    }
  }
  showPreLivePreviewModal();
}

export async function selectStreamMode(mode) {
  const nextMode = mode === 'audio' ? 'audio' : 'video'; selectedStreamMode = nextMode;
  const videoPreviewWrap = document.getElementById('preview-video-box'), audioPreviewWrap = document.getElementById('preview-audio-box'), topicWrap = document.getElementById('preview-podcast-topic-wrap'), modeVideoBtn = document.getElementById('preview-mode-video-btn'), modeAudioBtn = document.getElementById('preview-mode-audio-btn'), vidEl = document.getElementById('preview-camera-video');
  if (modeVideoBtn && modeAudioBtn) { modeVideoBtn.classList.toggle('active', nextMode === 'video'); modeAudioBtn.classList.toggle('active', nextMode === 'audio'); }
  if (nextMode === 'audio') {
    if (localStream) localStream.getVideoTracks().forEach((t) => { localStream.removeTrack(t); t.stop(); });
    else if (navigator.mediaDevices?.getUserMedia) { try { localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (_e) {} }
    if (vidEl) vidEl.srcObject = null;
    videoPreviewWrap?.classList.add('hidden'); audioPreviewWrap?.classList.remove('hidden'); topicWrap?.classList.remove('hidden');
    const pBtn = document.querySelector('#preview-main-cat-pills button[data-main-cat="🎙️ Podcast"]'); if (pBtn) selectMainPreviewCategory(pBtn, '🎙️ Podcast');
  } else {
    if (localStream && localStream.getVideoTracks().length === 0 && navigator.mediaDevices?.getUserMedia) {
      try { const cs = await navigator.mediaDevices.getUserMedia({ video: { facingMode: currentCameraFacingMode, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false }); cs.getVideoTracks().forEach((t) => localStream.addTrack(t)); }
      catch (_e) { alert('Keine Kamera verfügbar oder Zugriff verweigert – bleibe im Podcast / Audio-Only-Modus.'); selectedStreamMode = 'audio'; return selectStreamMode('audio'); }
    }
    audioPreviewWrap?.classList.add('hidden'); videoPreviewWrap?.classList.remove('hidden'); topicWrap?.classList.add('hidden');
    if (vidEl && localStream) { vidEl.srcObject = localStream; vidEl.muted = true; vidEl.play().catch(() => {}); }
    if (selectedMainCategory === '🎙️ Podcast') { const cBtn = document.querySelector('#preview-main-cat-pills button[data-main-cat="💬 Plaudern"]'); if (cBtn) selectMainPreviewCategory(cBtn, '💬 Plaudern'); }
  }
}

function showPreLivePreviewModal() {
  let previewModal = document.getElementById('live-preview-modal');
  selectedMainCategory = selectedStreamMode === 'audio' ? '🎙️ Podcast' : '💬 Plaudern';
  selectedSubCategory = selectedStreamMode === 'audio' ? 'Campus Talk' : 'Allgemein';
  if (!previewModal) {
    previewModal = document.createElement('div'); previewModal.id = 'live-preview-modal';
    previewModal.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(9,13,22,0.96);z-index:10000;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;overflow-y:auto;';
    previewModal.innerHTML = `<div style="width:100%;max-width:440px;background:#0f172a;border:1px solid var(--border);border-radius:16px;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 20px 40px rgba(0,0,0,0.8);max-height:95vh;"><div style="padding:14px 16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-shrink:0;"><h3 style="font-size:15px;font-weight:900;color:#fff;margin:0;">🎥 Live & Podcast Setup</h3><button type="button" onclick="closePreLivePreview()" aria-label="Setup schließen" style="background:none;border:none;color:#fff;font-size:22px;cursor:pointer;">&times;</button></div><div style="padding:10px 16px 0;flex-shrink:0;"><div class="live-mode-switch" role="tablist" aria-label="Übertragungsmodus wählen"><button type="button" id="preview-mode-video-btn" data-stream-mode="video" class="live-mode-switch-btn active" onclick="selectStreamMode('video')">🎥 Video-Live</button><button type="button" id="preview-mode-audio-btn" data-stream-mode="audio" class="live-mode-switch-btn" onclick="selectStreamMode('audio')">🎙️ Podcast / Audio-Raum</button></div></div><div id="preview-video-box" style="position:relative;width:100%;height:170px;background:#000;flex-shrink:0;margin-top:10px;"><video id="preview-camera-video" autoplay muted playsinline style="width:100%;height:100%;object-fit:cover;"></video><div style="position:absolute;top:10px;left:10px;background:rgba(16,185,129,0.2);border:1px solid #10b981;color:#10b981;padding:3px 8px;border-radius:20px;font-size:10px;font-weight:800;">Kamera bereit (WebRTC HD) 🎥</div></div><div id="preview-audio-box" class="hidden podcast-preview-studio" style="margin-top:10px;"><div class="podcast-preview-badge">🎙️ Audio-Only / Podcast-Raum</div><div class="podcast-preview-waves" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div><p class="podcast-preview-hint">Kamera bleibt aus • Spart Daten & Akku • Gäste können per ✋ Hand heben auf die Bühne</p></div><div style="padding:14px 16px;display:flex;flex-direction:column;gap:8px;overflow-y:auto;flex:1;"><label style="font-size:11px;font-weight:600;color:var(--text-muted);">1. Hauptkategorie wählen:</label><div id="preview-main-cat-pills" style="display:flex;gap:6px;flex-wrap:wrap;"><button type="button" data-main-cat="🎙️ Podcast" class="cat-pill" onclick="selectMainPreviewCategory(this,'🎙️ Podcast')" style="background:rgba(255,255,255,0.06);border:1px solid var(--border);padding:5px 10px;border-radius:20px;color:#fff;font-size:11px;font-weight:800;cursor:pointer;">🎙️ Podcast</button><button type="button" data-main-cat="💬 Plaudern" class="cat-pill active" onclick="selectMainPreviewCategory(this,'💬 Plaudern')" style="background:var(--gradient-main);border:none;padding:5px 10px;border-radius:20px;color:#fff;font-size:11px;font-weight:800;cursor:pointer;">💬 Plaudern</button><button type="button" data-main-cat="🎮 Gaming" class="cat-pill" onclick="selectMainPreviewCategory(this,'🎮 Gaming')" style="background:rgba(255,255,255,0.06);border:1px solid var(--border);padding:5px 10px;border-radius:20px;color:#fff;font-size:11px;font-weight:800;cursor:pointer;">🎮 Gaming</button><button type="button" data-main-cat="🎵 Musik" class="cat-pill" onclick="selectMainPreviewCategory(this,'🎵 Musik')" style="background:rgba(255,255,255,0.06);border:1px solid var(--border);padding:5px 10px;border-radius:20px;color:#fff;font-size:11px;font-weight:800;cursor:pointer;">🎵 Musik</button><button type="button" data-main-cat="📚 Lernen" class="cat-pill" onclick="selectMainPreviewCategory(this,'📚 Lernen')" style="background:rgba(255,255,255,0.06);border:1px solid var(--border);padding:5px 10px;border-radius:20px;color:#fff;font-size:11px;font-weight:800;cursor:pointer;">📚 Lernen</button></div><label style="font-size:11px;font-weight:600;color:var(--text-muted);margin-top:2px;">2. Genre / Unterkategorie:</label><div id="preview-sub-cat-pills" style="display:flex;gap:5px;flex-wrap:wrap;max-height:80px;overflow-y:auto;"></div><div id="preview-podcast-topic-wrap" class="hidden"><label for="preview-podcast-topic-input" style="font-size:11px;font-weight:600;color:var(--text-muted);display:block;margin-bottom:4px;">🎙️ Podcast-Thema / Episode (optional):</label><input type="text" id="preview-podcast-topic-input" placeholder="z. B. Folge #12: Prüfungstipps & Campus-Talk" style="background:rgba(255,255,255,0.06);border:1px solid var(--border);border-radius:8px;padding:8px 10px;color:#fff;font-size:11px;width:100%;margin:0;"></div><label for="preview-stream-title-input" style="font-size:11px;font-weight:600;color:var(--text-muted);margin-top:2px;">Stream- / Raum-Titel:</label><input type="text" id="preview-stream-title-input" placeholder="z. B. Live Coding, Campus Podcast oder Q&A..." style="background:rgba(255,255,255,0.06);border:1px solid var(--border);border-radius:8px;padding:8px 10px;color:#fff;font-size:11px;margin:0;"><label for="preview-location-input" style="font-size:11px;font-weight:600;color:var(--text-muted);">Standort / Hörsaal:</label><input type="text" id="preview-location-input" value="Uni Wien Hauptgebäude" style="background:rgba(255,255,255,0.06);border:1px solid var(--border);border-radius:8px;padding:8px 10px;color:#fff;font-size:11px;margin:0;"><button type="button" class="btn" onclick="confirmAndStartLiveStream()" style="margin-top:6px;background:var(--gradient-main);font-weight:900;padding:10px;font-size:12px;">Jetzt live gehen 🚀</button></div></div>`;
    document.body.appendChild(previewModal);
  } else previewModal.classList.remove('hidden');
  selectStreamMode(selectedStreamMode);
}

export function selectMainPreviewCategory(btnElement, mainCat) {
  selectedMainCategory = mainCat;
  document.querySelectorAll('#preview-main-cat-pills button').forEach(b => { b.classList.remove('active'); b.style.background = 'rgba(255,255,255,0.06)'; b.style.border = '1px solid var(--border)'; });
  btnElement.classList.add('active'); btnElement.style.background = 'var(--gradient-main)'; btnElement.style.border = 'none';
  updateSubCategoriesUI(mainCat);
}

function updateSubCategoriesUI(mainCat) {
  const subContainer = document.getElementById('preview-sub-cat-pills'); if (!subContainer) return;
  const subs = subCategoriesMap[mainCat] || ['Allgemein']; selectedSubCategory = subs[0]; subContainer.innerHTML = '';
  subs.forEach((sub, idx) => {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = idx === 0 ? 'cat-pill active' : 'cat-pill'; btn.textContent = sub;
    btn.style.cssText = idx === 0 ? 'background:rgba(99,102,241,0.3);border:1px solid #818cf8;padding:4px 10px;border-radius:16px;color:#fff;font-size:10px;font-weight:700;cursor:pointer;' : 'background:rgba(255,255,255,0.04);border:1px solid var(--border);padding:4px 10px;border-radius:16px;color:var(--text-muted);font-size:10px;font-weight:700;cursor:pointer;';
    btn.onclick = () => { selectedSubCategory = sub; document.querySelectorAll('#preview-sub-cat-pills button').forEach(b => { b.style.background = 'rgba(255,255,255,0.04)'; b.style.border = '1px solid var(--border)'; b.style.color = 'var(--text-muted)'; }); btn.style.background = 'rgba(99,102,241,0.3)'; btn.style.border = '1px solid #818cf8'; btn.style.color = '#fff'; };
    subContainer.appendChild(btn);
  });
}

export function closePreLivePreview() { document.getElementById('live-preview-modal')?.classList.add('hidden'); if (localStream && !activeStreamId) { localStream.getTracks().forEach(t => t.stop()); localStream = null; } }

export async function confirmAndStartLiveStream() {
  const location = document.getElementById('preview-location-input')?.value.trim() || 'Uni Wien', customTitle = document.getElementById('preview-stream-title-input')?.value.trim() || '';
  const podcastTopic = selectedStreamMode === 'audio' ? (document.getElementById('preview-podcast-topic-input')?.value.trim() || '') : '';
  const effectiveMainCat = selectedStreamMode === 'audio' && !selectedMainCategory.includes('Podcast') ? `🎙️ Podcast (${selectedMainCategory})` : selectedMainCategory;
  const finalCategoryLabel = `${effectiveMainCat} • ${selectedSubCategory}`, finalTitle = customTitle || (selectedStreamMode === 'audio' ? (podcastTopic || `🎙️ ${selectedSubCategory} Podcast (${location})`) : `${selectedSubCategory} live aus ${location}`);
  if (!validateInputOrAlert(finalCategoryLabel) || !validateInputOrAlert(location)) return;
  if (podcastTopic && !validateInputOrAlert(podcastTopic)) return;
  if (!canPollNetwork()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Live-Stream kann aktuell nicht gestartet werden.'); return; }
  document.getElementById('live-preview-modal')?.classList.add('hidden');
  await startLiveStreamBroadcast(finalCategoryLabel, location, finalTitle, 'active', selectedStreamMode, podcastTopic);
}

async function startLiveStreamBroadcast(category, location, title, streamUrl = 'active', streamMode = 'video', podcastTopic = '') {
  try {
    const expiresAt = new Date(Date.now() + MAX_STREAM_DURATION_MS).toISOString();
    const basePayload = { id: crypto.randomUUID(), host_email: state.currentUserEmail, title, category, location, stream_url: streamUrl, viewers_count: 1, likes_count: 0, expires_at: expiresAt, created_at: new Date().toISOString() };
    let insertRes = await _supabase.from('live_streams').insert([{ ...basePayload, stream_mode: streamMode, podcast_topic: podcastTopic || null }]).select().single();
    if (insertRes.error && /stream_mode|podcast_topic/i.test(insertRes.error.message || '')) insertRes = await _supabase.from('live_streams').insert([basePayload]).select().single();
    const { data, error } = insertRes;
    if (error) { if (isNetworkError(error)) renderOfflineBanner(true); alert('Datenbank-Fehler beim Starten: ' + error.message); return; }
    activeStreamId = data.id; activeStreamHostEmail = data.host_email || state.currentUserEmail || '';
    activeStreamTitle = data.title || title || category || 'Campus Live-Stream';
    activeStreamMode = streamMode === 'audio' || isPodcastStream(data) ? 'audio' : 'video';
    activePodcastTopic = data.podcast_topic || podcastTopic || ''; warningShownForStreamId = null; endedStreamIds.delete(String(data.id));
    loadLiveStreams();
    if (activeStreamMode !== 'audio') startCanvasBroadcasting();
    startHostStreamDurationWatch(data.id, data.expires_at || expiresAt);
    if (localStream) openLiveFullscreen(data.id, category, location, title, true, data.host_email, activeStreamMode, activePodcastTopic);
  } catch (err) {
    if (isNetworkError(err)) renderOfflineBanner(true); alert('Fehler beim Starten des Streams: ' + err.message);
    if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  }
}

function startCanvasBroadcasting() {
  if (broadcastInterval) clearInterval(broadcastInterval);
  if (activeStreamMode === 'audio') return;
  const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 540;
  const ctx = canvas.getContext('2d'), video = document.createElement('video');
  video.autoplay = true; video.playsInline = true; video.muted = true; video.srcObject = localStream; video.play().catch(() => {});
  broadcastInterval = setInterval(async () => {
    if (!activeStreamId || !localStream || activeStreamMode === 'audio' || endedStreamIds.has(String(activeStreamId)) || !canPollNetwork()) return;
    try { if (video.srcObject !== localStream) { video.srcObject = localStream; video.play().catch(() => {}); } ctx.drawImage(video, 0, 0, canvas.width, canvas.height); await _supabase.from('live_streams').update({ current_frame: canvas.toDataURL('image/jpeg', 0.55) }).eq('id', activeStreamId); } catch (e) {}
  }, HOST_FRAME_BROADCAST_MS);
}

function buildStreamCardHtml(stream, options) {
  const { isEnded, isFollowed, isMyStream, isMobileDevice, streamerAvatarUrl } = options;
  const category = stream.category || 'Live Stream', location = stream.location || 'Wien / Campus', streamTitle = stream.title || 'Campus Stream', streamId = stream.id ? String(stream.id) : '0000';
  const hostEmail = stream.host_email || '', normalizedHost = hostEmail.trim().toLowerCase(), hostShortName = hostEmail ? hostEmail.split('@')[0] : 'streamer', viewers = stream.viewers_count || 1;
  const followLabels = getLiveFollowButtonLabels(), isAudioRoom = isPodcastStream(stream), modeParam = isAudioRoom ? 'audio' : 'video', topicParam = stream.podcast_topic || '';
  let bgHtml = '';
  if (isEnded) bgHtml = `<div style="position:absolute;top:0;left:0;width:100%;height:100%;background:#090d16;display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:1;filter:grayscale(35%);"><div style="width:80px;height:80px;border-radius:50%;border:2px solid var(--text-muted);overflow:hidden;opacity:0.55;margin-bottom:10px;"><img src="${streamerAvatarUrl}" alt="Streamer" style="width:100%;height:100%;object-fit:cover;"></div><div style="position:absolute;top:41%;left:50%;transform:translate(-50%,-50%);z-index:20;pointer-events:none;"><span class="rubber-stamp-ended">Beendet</span></div></div>`;
  else if (isAudioRoom) bgHtml = `<div class="podcast-card-bg" style="position:absolute;top:0;left:0;width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:1;"><div class="podcast-card-avatar-ring"><img src="${streamerAvatarUrl}" alt="Podcast Host" style="width:100%;height:100%;object-fit:cover;"></div><div class="podcast-card-waves" aria-hidden="true"><span></span><span></span><span></span><span></span><span></span></div><span class="podcast-card-pill">🎙️ AUDIO-PODCAST • NUR TON</span></div>`;
  else if (isMobileDevice) bgHtml = `<div style="position:absolute;top:0;left:0;width:100%;height:100%;background:radial-gradient(circle at center,#1e293b 0%,#090d16 100%);display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:1;"><div style="width:88px;height:88px;border-radius:50%;border:3px solid var(--primary);overflow:hidden;box-shadow:0 8px 24px rgba(0,0,0,0.6);background:#0f172a;margin-bottom:10px;"><img src="${streamerAvatarUrl}" alt="Streamer" style="width:100%;height:100%;object-fit:cover;"></div><span style="font-size:11px;font-weight:800;color:var(--text-muted);background:rgba(255,255,255,0.05);padding:4px 10px;border-radius:20px;border:1px solid var(--border);">Live-Profil 🔴</span></div>`;
  else bgHtml = `<div style="position:absolute;top:0;left:0;width:100%;height:100%;z-index:1;overflow:hidden;background:#000;"><img id="grid-thumb-img-${escapeAttr(streamId)}" src="${stream.current_frame || streamerAvatarUrl}" style="width:100%;height:100%;object-fit:cover;" muted playsinline alt="Live Vorschau"></div>`;
  const followBtnHtml = (!isMyStream && hostEmail) ? `<button type="button" class="inline-follow-btn inline-follow-btn--live-card ${isFollowed ? 'is-following' : ''}" data-follow-email="${escapeAttr(normalizedHost)}" data-follow-name="${escapeAttr(hostShortName)}" aria-pressed="${isFollowed}" aria-label="${isFollowed ? `${escapeAttr(hostShortName)} nicht mehr folgen` : `${escapeAttr(hostShortName)} folgen`}" onclick="event.stopPropagation();window.toggleStreamHostFollow('${escapeAttr(hostEmail)}',this)">${isFollowed ? followLabels.following : followLabels.follow}</button>` : '';
  const badgeHtml = isEnded
    ? `<div style="position:absolute;top:12px;left:12px;right:12px;display:flex;justify-content:space-between;align-items:center;gap:6px;z-index:12;"><div style="background:rgba(100,116,139,0.25);border:1px solid rgba(100,116,139,0.6);color:#94a3b8;padding:3px 8px;border-radius:20px;font-size:10px;font-weight:900;">VERGANGEN</div>${followBtnHtml}</div>`
    : `<div style="position:absolute;top:12px;left:12px;right:12px;display:flex;justify-content:space-between;align-items:center;gap:6px;z-index:12;"><div style="display:flex;gap:6px;align-items:center;"><div style="background:${isAudioRoom ? 'rgba(99,102,241,0.32)' : 'rgba(239,68,68,0.25)'};border:1px solid ${isAudioRoom ? 'rgba(129,140,248,0.7)' : 'rgba(239,68,68,0.6)'};color:${isAudioRoom ? '#c7d2fe' : '#ef4444'};padding:3px 8px;border-radius:20px;font-size:10px;font-weight:900;display:flex;align-items:center;gap:4px;backdrop-filter:blur(4px);"><span style="width:6px;height:6px;background:${isAudioRoom ? '#818cf8' : '#ef4444'};border-radius:50%;display:inline-block;"></span> ${isAudioRoom ? '🎙️ PODCAST' : 'LIVE'}</div></div>${followBtnHtml}</div>`;
  const hostLinkHtml = hostEmail ? `<button type="button" onclick="event.stopPropagation();if(window.openPublicProfile)window.openPublicProfile('${escapeAttr(hostEmail)}');" style="background:transparent;border:none;padding:0;color:#cbd5e1;font-size:10px;font-weight:800;cursor:pointer;margin-bottom:4px;text-align:left;">@${escapeHtml(hostShortName)}</button>` : '';
  const ctaText = isEnded ? 'Details ansehen 🔍' : isAudioRoom ? '🎙️ Podcast beitreten' : 'Vollbild beitreten 🚀';
  return `${bgHtml}${badgeHtml}<div style="position:absolute;bottom:0;left:0;width:100%;background:linear-gradient(0deg,rgba(9,13,22,0.98) 20%,rgba(9,13,22,0.7) 75%,transparent 100%);padding:20px 14px 14px;display:flex;flex-direction:column;align-items:flex-start;z-index:10;box-sizing:border-box;"><div style="font-size:11px;font-weight:800;color:#818cf8;margin-bottom:2px;">${isEnded ? '⏹️' : isAudioRoom ? '🎙️' : '🔴'} ${escapeHtml(category)}</div><div style="font-size:13px;color:#fff;font-weight:900;margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;">${escapeHtml(streamTitle)}</div>${hostLinkHtml}<div style="font-size:10px;color:var(--text-muted);margin-bottom:8px;">${isEnded ? 'Stream beendet' : isAudioRoom ? `🎧 ${viewers} Zuhörer im Raum` : `👥 ${viewers} Zuschauer aktiv`}</div><button type="button" class="btn" style="width:100%;padding:7px;font-size:11px;font-weight:900;background:var(--gradient-main);cursor:pointer;border-radius:8px;" onclick="event.stopPropagation();openLiveFullscreen('${escapeAttr(streamId)}','${escapeAttr(category)}','${escapeAttr(location)}','${escapeAttr(streamTitle)}',${Boolean(isMyStream)},'${escapeAttr(hostEmail)}','${modeParam}','${escapeAttr(topicParam)}')">${ctaText}</button></div>`;
}

function markCardAsEnded(cardEl, streamObj, meta) {
  if (!cardEl) return;
  const sId = streamObj?.id ? String(streamObj.id) : cardEl.getAttribute('data-stream-id') || '';
  if (sId) endedStreamIds.add(sId);
  cardEl.setAttribute('data-rendered-ended', '1');
  const hEmail = streamObj?.host_email || '', isFollowed = meta.followedSet.has(hEmail.toLowerCase()), isMyStream = state.currentUserEmail && hEmail.toLowerCase() === state.currentUserEmail.toLowerCase(), sAvatar = meta.avatarMap[hEmail.toLowerCase()] || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(hEmail || 'campus')}`;
  cardEl.innerHTML = buildStreamCardHtml({ ...(streamObj || {}), id: sId, status: 'ended', is_ended: true, stream_url: 'ended' }, { isEnded: true, isFollowed, isMyStream, isMobileDevice: meta.isMobileDevice, streamerAvatarUrl: sAvatar });
}

export async function loadLiveStreams() {
  ensureGiftAndDesktopStyles(); ensureLiveRankingButtonInLiveTab();
  const liveList = document.getElementById('live-streams-list'); if (!liveList) return;
  if (!canPollNetwork()) { renderOfflineBanner(true); liveList.innerHTML = '<p style="color:var(--text-muted);font-size:12px;text-align:center;padding:20px;">Offline – Live-Streams können aktuell nicht geladen werden.</p>'; return; }
  flushPendingModerationEmails().catch(() => {});
  liveList.innerHTML = '<p style="color:var(--text-muted);font-size:12px;text-align:center;padding:20px;">Lade Streams...</p>';
  const oneHourAgoIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  let query = _supabase.from('live_streams').select('*').gt('expires_at', oneHourAgoIso).order('created_at', { ascending: false });
  if (currentActiveFilter && currentActiveFilter !== 'Alle') {
    if (currentActiveFilter.includes('Podcast')) query = query.or('stream_mode.eq.audio,category.ilike.%Podcast%');
    else query = query.ilike('category', `%${currentActiveFilter}%`);
  }
  let { data: streams, error } = await query;
  if (error && currentActiveFilter && currentActiveFilter.includes('Podcast') && /stream_mode/i.test(error.message || '')) {
    const fallbackRes = await _supabase.from('live_streams').select('*').gt('expires_at', oneHourAgoIso).ilike('category', '%Podcast%').order('created_at', { ascending: false });
    streams = fallbackRes.data; error = fallbackRes.error;
  }
  if (error || !streams || streams.length === 0) {
    if (error && isNetworkError(error)) renderOfflineBanner(true);
    liveList.innerHTML = `<div style="text-align:center;padding:40px 20px;"><p style="color:var(--text-muted);font-size:13px;margin-bottom:12px;">Keine Streams oder Podcast-Räume für "${escapeHtml(currentActiveFilter)}".</p><p style="color:var(--text-muted);font-size:11px;">Starte deinen eigenen Video-Stream oder Audio-Podcast über "+ Neuer Beitrag"!</p></div>`;
    return;
  }
  const followedSet = await loadCombinedFollowingSet(), nowMs = Date.now();
  const sortedStreams = [...streams].sort((a, b) => {
    const aE = isStreamEnded(a, nowMs), bE = isStreamEnded(b, nowMs); if (aE !== bE) return aE ? 1 : -1;
    const aF = followedSet.has((a.host_email || '').toLowerCase()) ? 1 : 0, bF = followedSet.has((b.host_email || '').toLowerCase()) ? 1 : 0; if (bF !== aF) return bF - aF;
    const aEng = (Number(a.viewers_count) || 0) * 2 + (Number(a.likes_count) || 0), bEng = (Number(b.viewers_count) || 0) * 2 + (Number(b.likes_count) || 0);
    return bEng !== aEng ? bEng - aEng : new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  const hostEmails = [...new Set(sortedStreams.map(s => s.host_email).filter(Boolean))], avatarMap = {};
  if (hostEmails.length > 0) { try { const { data: usersData } = await _supabase.from('users').select('email,avatar_url').in('email', hostEmails); if (usersData) usersData.forEach(u => { if (u.email && u.avatar_url) avatarMap[u.email.toLowerCase()] = u.avatar_url; }); } catch (e) {} }
  liveList.innerHTML = ''; liveList.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;padding:16px;box-sizing:border-box;';
  const isMobileDevice = (window.innerWidth <= 768) || (navigator.maxTouchPoints > 0), streamCacheById = new Map(), gridMeta = { followedSet, avatarMap, isMobileDevice };
  for (const stream of sortedStreams) {
    const streamId = stream.id ? String(stream.id) : '0000'; streamCacheById.set(streamId, stream);
    const item = document.createElement('div'); item.className = 'reel-item'; item.setAttribute('data-stream-id', streamId);
    item.style.cssText = 'position:relative;width:100%;height:380px;overflow:hidden;background:#0b0f19;border:1px solid var(--border);border-radius:16px;cursor:pointer;box-shadow:0 10px 25px rgba(0,0,0,0.5);transition:transform 0.2s ease,border-color 0.2s ease;';
    item.onmouseover = () => { item.style.transform = 'translateY(-3px)'; item.style.borderColor = 'var(--primary)'; };
    item.onmouseout = () => { item.style.transform = 'translateY(0)'; item.style.borderColor = 'var(--border)'; };
    const category = stream.category || 'Live Stream', location = stream.location || 'Wien / Campus', streamTitle = stream.title || 'Campus Stream', hostEmail = stream.host_email || '', isAudioRoom = isPodcastStream(stream), isEnded = isStreamEnded(stream, Date.now());
    if (isEnded) item.setAttribute('data-rendered-ended', '1');
    const isFollowed = followedSet.has(hostEmail.toLowerCase()), isMyStream = state.currentUserEmail && hostEmail.toLowerCase() === state.currentUserEmail.toLowerCase(), streamerAvatarUrl = avatarMap[hostEmail.toLowerCase()] || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(hostEmail || 'campus')}`;
    item.innerHTML = buildStreamCardHtml(stream, { isEnded, isFollowed, isMyStream, isMobileDevice, streamerAvatarUrl });
    item.onclick = () => openLiveFullscreen(streamId, category, location, streamTitle, isMyStream, hostEmail, isAudioRoom ? 'audio' : 'video', stream.podcast_topic || '');
    liveList.appendChild(item);
  }
  if (streamGridChannel) { _supabase.removeChannel(streamGridChannel); streamGridChannel = null; }
  streamGridChannel = _supabase.channel('public:live_streams:grid_updates')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_streams' }, payload => {
      const updated = payload.new; if (!updated?.id) return;
      const sId = String(updated.id); streamCacheById.set(sId, { ...(streamCacheById.get(sId) || {}), ...updated });
      const cardEl = liveList.querySelector(`[data-stream-id="${sId}"]`); if (!cardEl) return;
      if (isStreamEnded(updated, Date.now())) markCardAsEnded(cardEl, updated, gridMeta);
      else if (!isMobileDevice && !isPodcastStream(updated) && updated.current_frame && cardEl.getAttribute('data-rendered-ended') !== '1') { const imgEl = document.getElementById(`grid-thumb-img-${sId}`); if (imgEl) imgEl.src = updated.current_frame; }
    })
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'live_streams' }, payload => {
      const deletedId = payload.old?.id ? String(payload.old.id) : null; if (!deletedId) return;
      endedStreamIds.add(deletedId); const cardEl = liveList.querySelector(`[data-stream-id="${deletedId}"]`);
      if (cardEl) markCardAsEnded(cardEl, streamCacheById.get(deletedId) || { id: deletedId }, gridMeta);
    }).subscribe();
  if (gridPollInterval) clearInterval(gridPollInterval);
  gridPollInterval = setInterval(async () => {
    if (!canPollNetwork() || !isLiveTabVisible()) return;
    const modal = document.getElementById('live-fullscreen-modal'); if (modal && !modal.classList.contains('hidden')) return;
    try {
      const { data: freshStreams } = await _supabase.from('live_streams').select('*').gt('expires_at', oneHourAgoIso);
      if (freshStreams) {
        const currentNow = Date.now(), seenIds = new Set();
        freshStreams.forEach(s => {
          const sId = String(s.id); seenIds.add(sId); streamCacheById.set(sId, s);
          const endedNow = isStreamEnded(s, currentNow), cardEl = liveList.querySelector(`[data-stream-id="${sId}"]`);
          if (endedNow && cardEl) { markCardAsEnded(cardEl, s, gridMeta); return; }
          if (!isMobileDevice && !endedNow && !isPodcastStream(s) && cardEl && cardEl.getAttribute('data-rendered-ended') !== '1') { const imgEl = document.getElementById(`grid-thumb-img-${sId}`); if (imgEl && s.current_frame) imgEl.src = s.current_frame; }
        });
        liveList.querySelectorAll('[data-stream-id]').forEach(cardEl => { const cId = cardEl.getAttribute('data-stream-id'); if (cId && !seenIds.has(cId)) markCardAsEnded(cardEl, streamCacheById.get(cId) || { id: cId }, gridMeta); });
      }
    } catch (e) {}
  }, GRID_POLL_MS);
}

export function setLiveFilter(element, category) { document.querySelectorAll('#live-filter-group .cat-pill').forEach(p => p.classList.remove('active')); element.classList.add('active'); currentActiveFilter = category; loadLiveStreams(); }

export async function openLiveFullscreen(streamId, category, location, streamTitle = '', isHost = false, hostEmail = '', streamModeHint = 'video', podcastTopicHint = '') {
  const previousRedirectOverlay = document.getElementById('stream-redirect-overlay'), preservedRedirectNode = previousRedirectOverlay ? previousRedirectOverlay.cloneNode(true) : null;
  cleanupResourcesBeforeStreamSwitch();
  const preCheckIsHost = isHost || (Boolean(state.currentUserEmail) && Boolean(hostEmail) && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase());
  if (!preCheckIsHost && state.currentUserEmail) { const preSanction = await checkActiveStreamSanction(streamId, hostEmail, state.currentUserEmail); if (preSanction) { showStreamSanctionConfirmModal(preSanction); return; } }
  activeStreamId = streamId; activeStreamHostEmail = hostEmail || ''; activeStreamTitle = streamTitle || category || 'Campus Live-Stream';
  activeStreamMode = (streamModeHint === 'audio' || isPodcastStream({ category })) ? 'audio' : 'video'; activePodcastTopic = podcastTopicHint || '';
  activeStreamChatParticipants.clear(); isFetchingFrame = false; desktopChatCollapsed = false; ensureGiftAndDesktopStyles();
  const modal = document.getElementById('live-fullscreen-modal'); if (modal) modal.classList.remove('hidden');
  const titleDisplay = document.getElementById('active-live-title-display'), hostDisplay = document.getElementById('active-live-host-display'), playerContainer = document.getElementById('live-stream-player-container'), chatInputContainer = document.getElementById('live-chat-input-container');
  if (titleDisplay) titleDisplay.textContent = `${activeStreamMode === 'audio' ? '🎙️' : '🔴'} ${streamTitle || category}`;
  if (hostDisplay) hostDisplay.textContent = `📍 ${location || 'Wien / Campus'}${hostEmail ? ` • ${hostEmail.split('@')[0]}` : ''}`;
  const currentUserIsHost = isHost || (Boolean(state.currentUserEmail) && Boolean(hostEmail) && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase());
  if (!currentUserIsHost && localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  let currentViewers = 1, currentLikes = 0, initialFrame = null;
  if (canPollNetwork()) {
    try {
      const { data: streamData, error: streamErr } = await _supabase.from('live_streams').select('*').eq('id', streamId).single();
      const fetchedHostEmail = streamData?.host_email || hostEmail; if (fetchedHostEmail) activeStreamHostEmail = fetchedHostEmail;
      const realIsHost = Boolean(state.currentUserEmail) && Boolean(fetchedHostEmail) && state.currentUserEmail.toLowerCase() === fetchedHostEmail.toLowerCase();
      if (!realIsHost && state.currentUserEmail) { const activeSanction = await checkActiveStreamSanction(streamId, fetchedHostEmail, state.currentUserEmail); if (activeSanction) { await closeLiveFullscreen(); showStreamSanctionConfirmModal(activeSanction); return; } }
      if (!realIsHost && (streamErr || !streamData || isStreamEnded(streamData, Date.now()))) { endedStreamIds.add(String(streamId)); await redirectViewerToNextLiveStream(String(streamId), 'already-ended'); return; }
      if (streamData) {
        if (streamData.host_email && !hostEmail) hostEmail = streamData.host_email;
        if (isPodcastStream(streamData)) activeStreamMode = 'audio';
        if (streamData.podcast_topic) activePodcastTopic = streamData.podcast_topic;
        activeStreamTitle = streamData.title || streamTitle || streamData.category || category || activeStreamTitle;
        if (titleDisplay) titleDisplay.textContent = `${activeStreamMode === 'audio' ? '🎙️' : '🔴'} ${activeStreamTitle}`;
        currentViewers = Math.max(1, Number(streamData.viewers_count) || 1); currentLikes = Number(streamData.likes_count) || 0; initialFrame = streamData.current_frame || null;
        if (realIsHost && streamData.expires_at) startHostStreamDurationWatch(streamId, streamData.expires_at);
        if (!realIsHost && activeViewerTrackedStreamId !== String(streamId)) { activeViewerTrackedStreamId = String(streamId); currentViewers += 1; await _supabase.from('live_streams').update({ viewers_count: currentViewers }).eq('id', streamId); }
      }
    } catch (e) { console.warn('Viewer Count Sync Fehler:', e); }
  }
  const finalIsHost = Boolean(state.currentUserEmail) && Boolean(hostEmail) && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase();
  activeStreamHostEmail = hostEmail || activeStreamHostEmail;
  let isFollowingHost = false;
  if (!finalIsHost && activeStreamHostEmail && state.currentUserEmail && canPollNetwork()) { const followedSet = await loadCombinedFollowingSet(); isFollowingHost = followedSet.has(activeStreamHostEmail.trim().toLowerCase()); }
  syncModerationContext(); await loadStreamModerators(activeStreamHostEmail); subscribeToStreamModerators(activeStreamHostEmail, refreshChatAndModerationUi);
  if (finalIsHost && !localStream && navigator.mediaDevices?.getUserMedia) {
    try {
      if (activeStreamMode === 'audio') localStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      else { localStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: currentCameraFacingMode, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); startCanvasBroadcasting(); }
    } catch (_camErr) {}
  }
  let topBar = document.getElementById('live-top-overlay-bar');
  if (!topBar && playerContainer) { topBar = document.createElement('div'); topBar.id = 'live-top-overlay-bar'; topBar.className = 'live-top-overlay-bar'; playerContainer.style.position = 'relative'; } else if (topBar) topBar.className = 'live-top-overlay-bar';
  if (topBar) {
    const followLabels = getLiveFollowButtonLabels(), normalizedHostEmail = String(activeStreamHostEmail || '').trim().toLowerCase(), hostShortName = activeStreamHostEmail ? activeStreamHostEmail.split('@')[0] : 'streamer';
    const topFollowBtnHtml = (!finalIsHost && activeStreamHostEmail) ? `<button type="button" class="inline-follow-btn inline-follow-btn--live-top ${isFollowingHost ? 'is-following' : ''}" data-follow-email="${escapeAttr(normalizedHostEmail)}" data-follow-name="${escapeAttr(hostShortName)}" aria-pressed="${isFollowingHost}" aria-label="${isFollowingHost ? `${escapeAttr(hostShortName)} nicht mehr folgen` : `${escapeAttr(hostShortName)} folgen`}" onclick="event.stopPropagation();window.toggleStreamHostFollow('${escapeAttr(activeStreamHostEmail)}',this)">${isFollowingHost ? followLabels.following : followLabels.follow}</button>` : '';
    topBar.innerHTML = `<div class="live-top-bar-left">${topFollowBtnHtml}<button type="button" onclick="subscribeToCreator('${escapeAttr(hostEmail)}')" class="btn live-abo-btn" style="margin:0;width:auto;height:32px;background:linear-gradient(135deg,#8b5cf6,#3b82f6);color:#fff;font-size:11px;font-weight:900;padding:0 14px;border-radius:20px;border:none;cursor:pointer;box-shadow:0 4px 15px rgba(139,92,246,0.4);display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;">⭐ Abo (${SUBSCRIPTION_COST_POINTS}P<span class="live-abo-period">/Mo</span>)</button><span id="webrtc-connection-badge" style="height:26px;background:rgba(99,102,241,0.25);border:1px solid #818cf8;color:#c7d2fe;padding:0 9px;border-radius:999px;font-size:10px;font-weight:800;display:inline-flex;align-items:center;white-space:nowrap;">${activeStreamMode === 'audio' ? 'Audio...' : 'WebRTC...'}</span></div><div class="live-top-bar-right"><div id="live-likes-counter-badge" onclick="sendScreenTapLike()">❤️ <span id="live-likes-count-num">${currentLikes}</span></div><div id="guaranteed-live-viewer-badge" style="pointer-events:auto;height:32px;background:rgba(15,23,42,0.85);border:2px solid #10b981;color:#fff;padding:0 14px;border-radius:20px;font-size:12px;font-weight:900;box-shadow:0 4px 15px rgba(0,0,0,0.5);display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;">👥 <span id="live-viewer-count" style="color:#10b981;">${currentViewers}</span><span class="live-viewers-label"> ${activeStreamMode === 'audio' ? 'Zuhörer' : 'Zuschauer'}</span></div></div>`;
  }
  if (playerContainer) {
    playerContainer.onclick = (e) => { if (e.target.tagName === 'BUTTON' || e.target.closest('button') || e.target.closest('#live-likes-counter-badge') || e.target.closest('.podcast-requests-panel')) return; sendScreenTapLikeAnim(e.clientX, e.clientY); };
    if (activeStreamMode === 'audio') {
      playerContainer.innerHTML = `<div id="podcast-stage-root" class="podcast-stage-root"></div>${finalIsHost ? '' : '<audio id="active-webrtc-viewer-audio" autoplay playsinline style="display:none;"></audio>'}`;
    } else if (finalIsHost && localStream) {
      playerContainer.innerHTML = `<video id="active-web-rtc-video" autoplay playsinline muted style="width:100%;height:100%;object-fit:cover;background:#000;position:absolute;top:0;left:0;"></video><div style="position:absolute;bottom:14px;left:50%;transform:translateX(-50%);z-index:99998;display:flex;gap:8px;flex-wrap:wrap;justify-content:center;"><button type="button" id="host-mic-toggle-btn" onclick="toggleHostMicrophone()" style="background:rgba(15,23,42,0.86);border:1px solid rgba(255,255,255,0.28);color:#fff;font-size:11px;font-weight:800;padding:7px 12px;border-radius:999px;cursor:pointer;">${isHostMicMuted ? '🔇 Mikro aus' : '🎤 Mikro an'}</button><button type="button" id="host-cam-toggle-btn" onclick="toggleHostCamera()" style="background:rgba(15,23,42,0.86);border:1px solid rgba(255,255,255,0.28);color:#fff;font-size:11px;font-weight:800;padding:7px 12px;border-radius:999px;cursor:pointer;">${isHostCamHidden ? '🚫 Kamera aus' : '📷 Kamera an'}</button><button type="button" id="host-cam-switch-btn" onclick="switchHostCamera()" style="background:rgba(15,23,42,0.86);border:1px solid rgba(255,255,255,0.28);color:#fff;font-size:11px;font-weight:800;padding:7px 12px;border-radius:999px;cursor:pointer;">🔄 Kamera drehen</button></div>`;
      const vidEl = document.getElementById('active-web-rtc-video'); if (vidEl && localStream) { vidEl.srcObject = localStream; vidEl.play().catch(() => {}); }
    } else {
      playerContainer.innerHTML = `<img id="active-stream-image-view" src="" style="width:100%;height:100%;object-fit:cover;background:#000;position:absolute;top:0;left:0;z-index:1;display:${initialFrame ? 'block' : 'none'};" alt="Live Stream"><video id="active-webrtc-viewer-video" autoplay playsinline style="width:100%;height:100%;object-fit:cover;background:#000;position:absolute;top:0;left:0;z-index:2;display:none;"></video><div id="webrtc-status-msg" style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);color:#fff;font-size:13px;background:rgba(0,0,0,0.85);padding:10px 20px;border-radius:10px;z-index:6;border:1px solid var(--border);">${initialFrame ? 'Verbinde WebRTC-Stream... 🔴' : 'Warte auf Live-Bild des Hosts... 🔴'}</div>`;
      if (initialFrame) applyStreamFrameToViewer(initialFrame);
    }
    if (topBar) playerContainer.appendChild(topBar);
    if (preservedRedirectNode instanceof HTMLElement) playerContainer.appendChild(preservedRedirectNode);
  }
  initWebRtcSignaling(streamId, finalIsHost);
  if (activeStreamMode === 'audio') await initPodcastRoomStage({ streamId, hostEmail: activeStreamHostEmail, title: activeStreamTitle, category, location, podcastTopic: activePodcastTopic, isHost: finalIsHost, canModerate: canCurrentUserModerateStream(), hostMicMuted: isHostMicMuted, myPeerId: getOrCreatePeerId(), localStream, remoteStream: viewerRemoteStream, onSendSignal: sendWebRtcSignal, onUserActivity: resetLiveInactivityTimer, onToggleHostMic: window.toggleHostMicrophone });
  startLiveInactivityWatch(streamId, finalIsHost);
  if (!finalIsHost) { subscribeToActiveStreamStatus(streamId); subscribeToStreamModerations(streamId, hostEmail); }
  if (viewerInterval) clearInterval(viewerInterval);
  viewerInterval = setInterval(async () => {
    if (!activeStreamId || !canPollNetwork()) return;
    try {
      const { data: sData, error: sErr } = await _supabase.from('live_streams').select('*').eq('id', activeStreamId).single();
      const streamEndedOrMissing = sErr || !sData || isStreamEnded(sData, Date.now()), checkIsHost = Boolean(state.currentUserEmail) && Boolean(sData?.host_email) && state.currentUserEmail.toLowerCase() === sData.host_email.toLowerCase();
      if (!checkIsHost && streamEndedOrMissing) { await handleActiveStreamEnded(activeStreamId, 'host'); return; }
      if (!checkIsHost && state.currentUserEmail) {
        const activeSanction = await checkActiveStreamSanction(activeStreamId, sData?.host_email || hostEmail, state.currentUserEmail); if (activeSanction) { await handleViewerSanctioned(activeSanction); return; }
        const activeMute = await checkActiveChatMute(activeStreamId, sData?.host_email || hostEmail, state.currentUserEmail);
        const currentMute = getActiveChatMuteRecord();
        if (activeMute) { if (!currentMute || String(currentMute.id) !== String(activeMute.id)) applyViewerChatMuteUi(activeMute); } else if (currentMute) clearViewerChatMuteUi();
      }
      if (sData) {
        const vSpan = document.getElementById('live-viewer-count'); if (vSpan) vSpan.textContent = Math.max(1, Number(sData.viewers_count) || 1);
        const lSpan = document.getElementById('live-likes-count-num'); if (lSpan) lSpan.textContent = sData.likes_count || 0;
        if (activeStreamMode !== 'audio') { const vv = document.getElementById('active-webrtc-viewer-video'); if (!checkIsHost && !(vv && vv.style.display === 'block' && vv.srcObject) && sData.current_frame) applyStreamFrameToViewer(sData.current_frame); }
      }
    } catch (err) {}
  }, VIEWER_POLL_MS);
  if (framePollInterval) clearInterval(framePollInterval);
  if (!finalIsHost && activeStreamMode !== 'audio') {
    framePollInterval = setInterval(async () => {
      if (!activeStreamId || activeStreamMode === 'audio' || !canPollNetwork() || isFetchingFrame) return;
      const vv = document.getElementById('active-webrtc-viewer-video'); if (vv && vv.style.display === 'block' && vv.srcObject) return;
      isFetchingFrame = true;
      try { const { data: fData } = await _supabase.from('live_streams').select('current_frame').eq('id', activeStreamId).single(); if (fData?.current_frame) applyStreamFrameToViewer(fData.current_frame); } catch (e) {} finally { isFetchingFrame = false; }
    }, FRAME_POLL_MS);
  }
  if (chatInputContainer) {
    if (finalIsHost) {
      chatInputContainer.innerHTML = `
        <div class="live-host-actions-bar">
          <button type="button" class="btn live-host-end-btn" style="background:#ef4444;color:#fff;font-weight:900;font-size:11px;padding:8px;border-radius:8px;margin:0;border:none;cursor:pointer;box-shadow:0 4px 12px rgba(239,68,68,0.4);" onclick="terminateActiveStream()">🛑 Beenden</button>
          <button type="button" class="btn live-host-studio-btn" style="background:linear-gradient(135deg,#f59e0b,#ec4899);color:#fff;font-weight:900;font-size:11px;padding:8px 10px;border-radius:8px;width:auto;margin:0;border:none;cursor:pointer;" onclick="openCreatorStudioModal()">💎 Studio</button>
          <button type="button" class="btn live-mod-inline-btn" style="background:linear-gradient(135deg,#10b981,#059669);color:#fff;font-weight:900;font-size:11px;padding:8px 9px;border-radius:8px;width:auto;margin:0;border:none;cursor:pointer;box-shadow:0 4px 12px rgba(16,185,129,0.35);" onclick="openLiveModeratorManager()">🛡️ Mods</button>
          <button type="button" class="btn live-mod-inline-btn" style="background:linear-gradient(135deg,#6366f1,#4f46e5);color:#fff;font-weight:900;font-size:11px;padding:8px 9px;border-radius:8px;width:auto;margin:0;border:none;cursor:pointer;box-shadow:0 4px 12px rgba(99,102,241,0.35);" onclick="openMuteModal()">🔇 Mute</button>
          <button type="button" class="btn live-mod-inline-btn" style="background:linear-gradient(135deg,#f59e0b,#d97706);color:#0f172a;font-weight:900;font-size:11px;padding:8px 9px;border-radius:8px;width:auto;margin:0;border:none;cursor:pointer;box-shadow:0 4px 12px rgba(245,158,11,0.35);" onclick="openTimeoutModal()">⏳ Timeout</button>
          <button type="button" class="btn live-mod-inline-btn" style="background:linear-gradient(135deg,#dc2626,#991b1b);color:#fff;font-weight:900;font-size:11px;padding:8px 9px;border-radius:8px;width:auto;margin:0;border:none;cursor:pointer;box-shadow:0 4px 12px rgba(220,38,38,0.35);" onclick="openBanModal()">🚫 Bannen</button>
          <button type="button" class="btn btn-secondary live-mod-inline-btn" style="font-weight:900;font-size:11px;padding:8px 9px;border-radius:8px;width:auto;margin:0;cursor:pointer;" onclick="openStreamerModerationDbModal()" title="Durchsuchbare Straf-Datenbank öffnen">📋 DB</button>
          <div class="live-mod-menu-wrap">
            <button type="button" id="live-host-mod-menu-btn" class="live-mod-toggle-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="live-host-mod-menu" onclick="toggleLiveModerationMenu('host', event)">🛡️ Moderation ▾</button>
            <div id="live-host-mod-menu" class="live-mod-popover hidden" role="menu" aria-label="Host-Moderationsmenü">
              <button type="button" role="menuitem" class="live-mod-menu-item" onclick="closeLiveModerationMenus(); openMuteModal()"><span>🔇 Chat-Mute</span><span class="live-mod-item-tag">10–60m</span></button>
              <button type="button" role="menuitem" class="live-mod-menu-item" onclick="closeLiveModerationMenus(); openTimeoutModal()"><span>⏳ Timeout</span><span class="live-mod-item-tag">Zuschauer</span></button>
              <button type="button" role="menuitem" class="live-mod-menu-item is-danger" onclick="closeLiveModerationMenus(); openBanModal()"><span>🚫 Bannen</span><span class="live-mod-item-tag">Fall-Nr.</span></button>
              <div class="live-mod-menu-divider" role="separator"></div>
              <button type="button" role="menuitem" class="live-mod-menu-item" onclick="closeLiveModerationMenus(); openLiveModeratorManager()"><span>🛡️ Mods verwalten</span><span class="live-mod-item-tag">Rollen</span></button>
              <button type="button" role="menuitem" class="live-mod-menu-item" onclick="closeLiveModerationMenus(); openStreamerModerationDbModal()"><span>📋 Straf-Datenbank</span><span class="live-mod-item-tag">Log</span></button>
            </div>
          </div>
        </div>
        <div style="display:flex;gap:4px;width:100%;">
          <input type="text" id="live-chat-input" placeholder="Als Host schreiben..." style="margin:0;font-size:11px;padding:8px 10px;flex:1;" onkeydown="if(event.key==='Enter') sendLiveChatMessage()">
          <button type="button" id="live-chat-send-btn" class="btn" style="width:auto;margin:0;padding:0 12px;font-size:11px;font-weight:800;" onclick="sendLiveChatMessage()">Senden</button>
        </div>`;
    } else renderViewerChatInputBar(hostEmail);
  }
  if (!finalIsHost && state.currentUserEmail) { const initialMute = await checkActiveChatMute(streamId, hostEmail, state.currentUserEmail); if (initialMute) applyViewerChatMuteUi(initialMute); else clearViewerChatMuteUi(); }
  const chatMessagesEl = document.getElementById('live-chat-messages');
  if (chatMessagesEl) { chatMessagesEl.style.cssText = 'height:168px;min-height:168px;max-height:168px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;padding:8px 10px;box-sizing:border-box;'; chatMessagesEl.innerHTML = `<div id="chat-status-msg" style="color:var(--text-muted);text-align:center;padding:10px;font-size:11px;">Chat verbunden 💬</div>`; }
  applyDesktopChatLayout(); setTimeout(() => applyDesktopChatLayout(), 60); await loadExistingChatMessages(streamId, true);
  if (chatChannel) _supabase.removeChannel(chatChannel);
  chatChannel = _supabase.channel(`public:live_chat_messages:stream_id=eq.${streamId}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat_messages', filter: `stream_id=eq.${streamId}` }, payload => appendMessageToChatUI(payload.new, false)).subscribe();
  if (chatPollInterval) clearInterval(chatPollInterval);
  chatPollInterval = setInterval(() => { if (canPollNetwork()) loadExistingChatMessages(streamId, false); }, CHAT_POLL_MS);
}

export async function redirectViewerToNextLiveStream(endedStreamId, reason = 'host') {
  endedStreamIds.add(String(endedStreamId)); cleanupResourcesBeforeStreamSwitch(); activeViewerTrackedStreamId = null;
  if (!canPollNetwork()) { await closeLiveFullscreen(); return null; }
  try {
    const nowIso = new Date().toISOString(), nowMs = Date.now();
    const { data: candidates } = await _supabase.from('live_streams').select('*').gt('expires_at', nowIso).neq('id', endedStreamId).order('viewers_count', { ascending: false }).limit(20);
    const activeCandidates = (candidates || []).filter((s) => !(!s || !s.id || String(s.id) === String(endedStreamId) || isStreamEnded(s, nowMs) || (state.currentUserEmail && s.host_email && s.host_email.toLowerCase() === state.currentUserEmail.toLowerCase())));
    let followedSet = new Set(); if (activeCandidates.length > 1 && state.currentUserEmail) followedSet = await loadCombinedFollowingSet();
    activeCandidates.sort((a, b) => {
      const aF = followedSet.has((a.host_email || '').toLowerCase()) ? 1 : 0, bF = followedSet.has((b.host_email || '').toLowerCase()) ? 1 : 0; if (bF !== aF) return bF - aF;
      const aV = Number(a.viewers_count) || 0, bV = Number(b.viewers_count) || 0; if (bV !== aV) return bV - aV;
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });
    if (activeCandidates.length > 0) {
      const next = activeCandidates[0];
      await openLiveFullscreen(String(next.id), next.category || 'Live Stream', next.location || 'Wien / Campus', next.title || 'Campus Stream', false, next.host_email || '', isPodcastStream(next) ? 'audio' : 'video', next.podcast_topic || '');
      showStreamRedirectOverlay(next, reason); return next;
    } else {
      activeStreamId = null; await closeLiveFullscreen();
      alert(reason === 'already-ended' ? 'Dieser Live-Stream ist bereits beendet. Aktuell ist kein weiterer Stream live.' : 'Dieser Live-Stream wurde vom Host beendet. Aktuell ist kein weiterer Stream live.');
      return null;
    }
  } catch (e) { activeStreamId = null; await closeLiveFullscreen(); return null; }
}

window.sendScreenTapLike = async function() {
  resetLiveInactivityTimer(); if (!activeStreamId) return;
  if (!canPollNetwork()) { renderOfflineBanner(true); return; }
  try {
    const { data } = await _supabase.from('live_streams').select('likes_count,host_email').eq('id', activeStreamId).single();
    const newLikes = (data?.likes_count || 0) + 1;
    await _supabase.from('live_streams').update({ likes_count: newLikes }).eq('id', activeStreamId);
    const lSpan = document.getElementById('live-likes-count-num'); if (lSpan) lSpan.textContent = newLikes;
    if (data?.host_email && !(state.currentUserEmail && state.currentUserEmail.toLowerCase() === data.host_email.toLowerCase())) await awardHostLikePoint(data.host_email);
  } catch (e) { if (isNetworkError(e)) renderOfflineBanner(true); }
};

function sendScreenTapLikeAnim(clientX, clientY) {
  sendScreenTapLike();
  const heart = document.createElement('div'); heart.innerHTML = '❤️';
  heart.style.cssText = `position:fixed;left:${clientX - 15}px;top:${clientY - 15}px;font-size:28px;z-index:999999;pointer-events:none;transition:transform 0.8s ease-out,opacity 0.8s ease-out;transform:scale(0.5) translateY(0);opacity:1;`;
  document.body.appendChild(heart);
  setTimeout(() => { heart.style.transform = `scale(1.4) translateY(-120px) rotate(${Math.random() * 40 - 20}deg)`; heart.style.opacity = '0'; }, 30);
  setTimeout(() => heart.remove(), 850);
}

window.handlePureLogicLogoClick = async function() { if (activeStreamId) await closeLiveFullscreen(); };
document.addEventListener('DOMContentLoaded', () => {
  ensureLiveRankingButtonInLiveTab();
  document.querySelectorAll('.logo, #logo, [onclick*="Home"], [onclick*="feed"]').forEach(el => {
    const orig = el.onclick; el.onclick = async (e) => { if (activeStreamId) await closeLiveFullscreen(); if (orig) orig(e); };
  });
});

async function loadExistingChatMessages(streamId, isInitialLoad = false) {
  if (!canPollNetwork()) return;
  try {
    const { data: messages, error } = await _supabase.from('live_chat_messages').select('*').eq('stream_id', streamId).order('created_at', { ascending: true }).limit(100);
    if (!error && messages) {
      const chatList = document.getElementById('live-chat-messages'); if (!chatList) return;
      const existingIds = new Set(Array.from(chatList.querySelectorAll('[data-msg-id]')).map(el => el.getAttribute('data-msg-id')));
      messages.forEach(msg => {
        if (isInitialLoad && ((msg.message_text?.includes('🎁') && msg.message_text?.includes('GESENDET')) || (msg.message_text?.includes('💸') && msg.message_text?.includes('CHEER')))) animatedGiftMsgIds.add(String(msg.id || `${msg.sender_email}_${msg.message_text}_${msg.created_at}`));
        if (!existingIds.has(String(msg.id))) appendMessageToChatUI(msg, isInitialLoad);
      });
    }
  } catch (e) {}
}

function appendMessageToChatUI(msg, skipGiftAnimation = false) {
  const chatList = document.getElementById('live-chat-messages'); if (!chatList) return;
  document.getElementById('chat-status-msg')?.remove();
  const rawSenderEmail = String(msg.sender_email || '').trim().toLowerCase();
  if (rawSenderEmail) { activeStreamChatParticipants.add(rawSenderEmail); syncModerationContext(); }
  const sender = msg.sender_email ? msg.sender_email.split('@')[0] : 'User', isMe = state.currentUserEmail && msg.sender_email && msg.sender_email.toLowerCase() === state.currentUserEmail.toLowerCase(), isHostSender = Boolean(activeStreamHostEmail && rawSenderEmail === activeStreamHostEmail.toLowerCase()), isModSender = Boolean(!isHostSender && rawSenderEmail && isStreamModerator(rawSenderEmail, activeStreamHostEmail));
  const color = isHostSender ? '#f59e0b' : isModSender ? '#34d399' : isMe ? '#10b981' : '#818cf8';
  const roleBadge = isHostSender ? `<span style="background:rgba(245,158,11,0.22);color:#fbbf24;border:1px solid rgba(245,158,11,0.45);border-radius:4px;padding:0 4px;font-size:9px;font-weight:900;margin-right:4px;">HOST</span>` : isModSender ? `<span style="background:rgba(16,185,129,0.2);color:#6ee7b7;border:1px solid rgba(16,185,129,0.45);border-radius:4px;padding:0 4px;font-size:9px;font-weight:900;margin-right:4px;">🛡️ MOD</span>` : '';
  const canModerateTarget = canCurrentUserModerateStream() && rawSenderEmail && !isHostSender && (!state.currentUserEmail || rawSenderEmail !== state.currentUserEmail.toLowerCase()) && (isCurrentUserStreamHost() || !isModSender);
  const canHostAssignMod = isCurrentUserStreamHost() && rawSenderEmail && !isHostSender && (!state.currentUserEmail || rawSenderEmail !== state.currentUserEmail.toLowerCase());
  const msgDiv = document.createElement('div'); msgDiv.setAttribute('data-msg-id', msg.id);
  msgDiv.style.cssText = 'background:rgba(255,255,255,0.06);padding:4px 8px;border-radius:6px;font-size:11px;line-height:1.35;word-break:break-word;flex-shrink:0;display:flex;align-items:flex-start;justify-content:space-between;gap:6px;';
  msgDiv.innerHTML = `<span style="flex:1;min-width:0;">${roleBadge}<strong style="color:${color};">${escapeHtml(sender)}:</strong> ${msg.message_text}</span>${(canModerateTarget || canHostAssignMod) ? `<span style="display:inline-flex;gap:4px;flex-shrink:0;">${canHostAssignMod ? `<button type="button" onclick="event.stopPropagation();openLiveModeratorManager('${escapeAttr(rawSenderEmail)}')" title="Moderator ernennen oder verwalten" aria-label="Moderatoren-Rolle für ${escapeAttr(sender)} verwalten" style="background:rgba(16,185,129,0.22);border:1px solid rgba(16,185,129,0.55);color:#6ee7b7;border-radius:6px;padding:1px 6px;font-size:10px;font-weight:800;cursor:pointer;">🛡️</button>` : ''}${canModerateTarget ? `<button type="button" onclick="event.stopPropagation();openMuteModal('${escapeAttr(rawSenderEmail)}')" title="Im Chat stummschalten" aria-label="${escapeAttr(sender)} im Chat stummschalten" style="background:rgba(99,102,241,0.24);border:1px solid rgba(129,140,248,0.55);color:#c7d2fe;border-radius:6px;padding:1px 6px;font-size:10px;font-weight:800;cursor:pointer;">🔇</button><button type="button" onclick="event.stopPropagation();openTimeoutModal('${escapeAttr(rawSenderEmail)}')" title="Zuschauer-Timeout vergeben" aria-label="Timeout für ${escapeAttr(sender)} vergeben" style="background:rgba(245,158,11,0.22);border:1px solid rgba(245,158,11,0.55);color:#fbbf24;border-radius:6px;padding:1px 6px;font-size:10px;font-weight:800;cursor:pointer;">⏳</button><button type="button" onclick="event.stopPropagation();openBanModal('${escapeAttr(rawSenderEmail)}')" title="Zuschauer bannen" aria-label="${escapeAttr(sender)} bannen" style="background:rgba(239,68,68,0.22);border:1px solid rgba(239,68,68,0.55);color:#fca5a5;border-radius:6px;padding:1px 6px;font-size:10px;font-weight:800;cursor:pointer;">🚫</button>` : ''}</span>` : ''}`;
  chatList.appendChild(msgDiv); chatList.scrollTop = chatList.scrollHeight;
  if (!skipGiftAnimation) triggerGiftAnimationIfNeeded(msg);
}

export async function sendLiveChatMessage() {
  resetLiveInactivityTimer(); const input = document.getElementById('live-chat-input'); if (!input) return;
  const msgText = input.value.trim(); if (!msgText) return;
  if (!state.currentUserEmail) { alert('Bitte logge dich ein, um im Chat zu schreiben.'); return; }
  if (!activeStreamId) { alert('Kein aktiver Stream verbunden!'); return; }
  if (!isCurrentUserStreamHost()) { const am = await checkActiveChatMute(activeStreamId, activeStreamHostEmail, state.currentUserEmail); if (am) { applyViewerChatMuteUi(am); alert(`🔇 Du bist im Chat aktuell stummgeschaltet (${formatRemainingTimeoutLabel(am.expires_at)} verbleibend).\nGrund: ${am.reason || 'Chat-Regeln beachten'}`); return; } }
  if (!validateInputOrAlert(msgText)) return;
  if (!canPollNetwork()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Nachricht konnte nicht gesendet werden.'); return; }
  try {
    const { error } = await _supabase.from('live_chat_messages').insert([{ id: crypto.randomUUID(), stream_id: activeStreamId, sender_email: state.currentUserEmail, message_text: msgText, created_at: new Date().toISOString() }]);
    if (error) { if (isNetworkError(error)) renderOfflineBanner(true); alert('Fehler beim Senden der Nachricht: ' + error.message); return; }
    input.value = '';
  } catch (err) { if (isNetworkError(err)) renderOfflineBanner(true); }
}

window.openGiftsGalleryModal = function(hostEmail) {
  resetLiveInactivityTimer(); getAudioContext(); let modal = document.getElementById('gifts-gallery-modal');
  if (!modal) {
    modal = document.createElement('div'); modal.id = 'gifts-gallery-modal'; modal.className = 'hidden';
    modal.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.85);z-index:20000;display:flex;justify-content:center;align-items:center;backdrop-filter:blur(6px);';
    modal.innerHTML = `<div style="background:var(--card);border:1px solid var(--border);width:92%;max-width:420px;height:82vh;border-radius:20px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 40px rgba(0,0,0,0.8);"><div style="padding:16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;background:rgba(255,255,255,0.02);"><div><h3 style="font-size:16px;font-weight:900;color:#fff;margin:0;">🎁 Campus Geschenke-Galerie</h3><p style="font-size:10px;color:var(--text-muted);margin:2px 0 0;">Der Streamer erhält doppelte Ranking- & Campus-Punkte (2×)!</p></div><button type="button" onclick="closeGiftsGalleryModal()" style="background:none;border:none;color:var(--text-muted);font-size:20px;cursor:pointer;">&times;</button></div><div id="gifts-grid-container" style="flex:1;overflow-y:auto;padding:14px;display:grid;grid-template-columns:repeat(2,1fr);gap:10px;"></div><div style="padding:12px 16px;border-top:1px solid var(--border);background:rgba(0,0,0,0.3);text-align:center;"><span style="font-size:10px;color:var(--text-muted);">Jedes Geschenk spielt seinen eigenen Sound & Animation ab! 🔊✨</span></div></div>`;
    document.body.appendChild(modal);
  }
  modal.classList.remove('hidden'); renderGiftsGrid(hostEmail);
};
window.closeGiftsGalleryModal = function() { document.getElementById('gifts-gallery-modal')?.classList.add('hidden'); };

function renderGiftsGrid(hostEmail) {
  const grid = document.getElementById('gifts-grid-container'); if (!grid) return;
  grid.innerHTML = '';
  campusGifts.forEach(gift => {
    const card = document.createElement('div');
    card.style.cssText = 'background:rgba(255,255,255,0.03);border:1px solid var(--border);border-radius:12px;padding:12px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:6px;cursor:pointer;transition:all 0.2s ease;';
    card.onmouseover = () => { card.style.borderColor = 'var(--primary)'; card.style.background = 'rgba(99,102,241,0.08)'; };
    card.onmouseout = () => { card.style.borderColor = 'var(--border)'; card.style.background = 'rgba(255,255,255,0.03)'; };
    card.onclick = () => sendLiveGift(gift.name, gift.cost, hostEmail, gift);
    card.innerHTML = `<div style="font-size:28px;">${gift.name.split(' ').pop()}</div><div style="font-size:12px;font-weight:800;color:#fff;">${gift.name}</div><div style="font-size:11px;font-weight:900;color:#f59e0b;background:rgba(245,158,11,0.15);padding:2px 8px;border-radius:10px;border:1px solid rgba(245,158,11,0.3);">⚡ ${gift.cost} P (Host: +${gift.cost * 2} P)</div>`;
    grid.appendChild(card);
  });
}

export async function subscribeToCreator(creatorEmail) {
  resetLiveInactivityTimer();
  if (!state.currentUserEmail) { alert('Bitte logge dich ein, um einen Creator zu abonnieren.'); return; }
  if (!creatorEmail) { alert('Kein Creator-Konto gefunden.'); return; }
  if (state.currentUserEmail.toLowerCase() === creatorEmail.toLowerCase()) { alert('Du kannst deinen eigenen Kanal nicht abonnieren! 😉'); return; }
  if (!canPollNetwork()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Abo aktuell nicht möglich.'); return; }
  if (!confirm(`Möchtest du diesen Creator für 1 Monat abonnieren? Kosten: ${SUBSCRIPTION_COST_POINTS} Campus-Punkte ⚡ (Streamer erhält ${SUBSCRIPTION_RANKING_POINTS.toLocaleString('de-AT')} Monatsranking-Punkte!)`)) return;
  try {
    const { data: transferRes, error: rpcErr } = await _supabase.rpc('transfer_live_support_points', {
      p_recipient_email: creatorEmail,
      p_cost: SUBSCRIPTION_COST_POINTS,
      p_recipient_bonus: SUBSCRIPTION_COST_POINTS
    });
    if (rpcErr) {
      if (/nicht genügend punkte/i.test(rpcErr.message || '')) { alert(`Du hast nicht genügend Campus-Punkte! Ein Abo kostet ${SUBSCRIPTION_COST_POINTS} P.`); return; }
      throw rpcErr;
    }
    const newMyScore = transferRes?.sender_score;
    if (typeof newMyScore === 'number') {
      const sb = document.getElementById('score'); if (sb) sb.textContent = `${newMyScore} P`;
      const pb = document.getElementById('points-page-score-badge'); if (pb) pb.textContent = `${newMyScore} P`;
    }
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await _supabase.from('channel_subscriptions').upsert([{ subscriber_email: state.currentUserEmail, creator_email: creatorEmail, monthly_points: SUBSCRIPTION_RANKING_POINTS, expires_at: expiresAt }], { onConflict: 'subscriber_email, creator_email' });
    if (activeStreamId) await _supabase.from('live_chat_messages').insert([{ id: crypto.randomUUID(), stream_id: activeStreamId, sender_email: state.currentUserEmail, message_text: `⭐ HAT DEN STREAMER ABONNIERT! (+${SUBSCRIPTION_RANKING_POINTS.toLocaleString('de-AT')} Monatsranking-P) 🎉`, created_at: new Date().toISOString() }]);
    alert(`Abo erfolgreich abgeschlossen! Der Streamer erhält ${SUBSCRIPTION_RANKING_POINTS.toLocaleString('de-AT')} Punkte im monatlichen Streamer-Ranking. 🎉`);
  } catch (err) { if (isNetworkError(err)) renderOfflineBanner(true); }
}

export async function sendLiveGift(giftName, cost, hostEmail, matchedGift = null) {
  resetLiveInactivityTimer(); getAudioContext();
  if (!state.currentUserEmail) { alert('Bitte logge dich ein, um Geschenke zu senden.'); return; }
  if (!hostEmail) { alert('Kein Empfänger-Streamer gefunden.'); return; }
  if (state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase()) { alert('Du kannst dir selbst keine Geschenke senden! 😉'); return; }
  if (!canPollNetwork()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Geschenk kann aktuell nicht gesendet werden.'); return; }
  try {
    const { data: transferRes, error: rpcErr } = await _supabase.rpc('transfer_live_support_points', {
      p_recipient_email: hostEmail,
      p_cost: cost,
      p_recipient_bonus: cost * 2
    });
    if (rpcErr) {
      if (/nicht genügend punkte/i.test(rpcErr.message || '')) { alert(`Du hast nicht genügend Campus-Punkte! Dieses Geschenk kostet ${cost} P.`); return; }
      throw rpcErr;
    }
    const newMyScore = transferRes?.sender_score;
    if (typeof newMyScore === 'number') {
      const sb = document.getElementById('score'); if (sb) sb.textContent = `${newMyScore} P`;
      const pb = document.getElementById('points-page-score-badge'); if (pb) pb.textContent = `${newMyScore} P`;
    }
    closeGiftsGalleryModal();
    const giftMessageText = `🎁 HAT ${giftName.toUpperCase()} (${cost} P) GESENDET! 🎉`, giftMsgId = crypto.randomUUID();
    animatedGiftMsgIds.add(giftMsgId); playLiveGiftAnimation(giftMessageText, state.currentUserEmail || 'Du', matchedGift);
    if (activeStreamId) await _supabase.from('live_chat_messages').insert([{ id: giftMsgId, stream_id: activeStreamId, sender_email: state.currentUserEmail, message_text: giftMessageText, created_at: new Date().toISOString() }]);
  } catch (err) { if (isNetworkError(err)) renderOfflineBanner(true); }
}

export async function terminateActiveStream() {
  closeLiveModerationMenus();
  if (!confirm('Möchtest du deinen Live-Stream wirklich beenden?')) return;
  if (broadcastInterval) clearInterval(broadcastInterval);
  if (framePollInterval) clearInterval(framePollInterval);
  if (gridPollInterval) clearInterval(gridPollInterval);
  isFetchingFrame = false;
  if (streamLimitCheckInterval) { clearInterval(streamLimitCheckInterval); streamLimitCheckInterval = null; }
  stopLiveInactivityWatch();
  const streamIdToEnd = activeStreamId ? String(activeStreamId) : null;
  if (streamIdToEnd) {
    endedStreamIds.add(streamIdToEnd); sendWebRtcSignal({ type: 'stream-ended', streamId: streamIdToEnd, reason: 'host' });
    const cardEl = document.getElementById('live-streams-list')?.querySelector(`[data-stream-id="${streamIdToEnd}"]`);
    if (cardEl) markCardAsEnded(cardEl, { id: streamIdToEnd }, { followedSet: new Set(), avatarMap: {}, isMobileDevice: (window.innerWidth <= 768) || (navigator.maxTouchPoints > 0) });
  }
  if (canPollNetwork() && streamIdToEnd) {
    try { const nowIso = new Date().toISOString(); const { error: updErr } = await _supabase.from('live_streams').update({ status: 'ended', stream_url: 'ended', expires_at: nowIso }).eq('id', streamIdToEnd); if (updErr) await _supabase.from('live_streams').update({ expires_at: nowIso }).eq('id', streamIdToEnd); } catch (err) {}
  }
  await closeLiveFullscreen();
}

export async function closeLiveFullscreen() {
  closeLiveModerationMenus();
  if (viewerInterval) clearInterval(viewerInterval);
  if (chatPollInterval) clearInterval(chatPollInterval);
  if (broadcastInterval) clearInterval(broadcastInterval);
  if (framePollInterval) clearInterval(framePollInterval);
  if (gridPollInterval) clearInterval(gridPollInterval);
  isFetchingFrame = false;
  if (streamLimitCheckInterval) { clearInterval(streamLimitCheckInterval); streamLimitCheckInterval = null; }
  if (redirectToastTimer) { clearTimeout(redirectToastTimer); redirectToastTimer = null; }
  stopLiveInactivityWatch();
  resetLiveSanctionsContext();
  closeModeratorManagerModal(); closeStreamerModerationDbModal(); closeCheerTipModal(); closeCreatorStudioModal();
  if (chatChannel) { try { _supabase.removeChannel(chatChannel); } catch (_e) {} chatChannel = null; }
  if (streamStatusChannel) { try { _supabase.removeChannel(streamStatusChannel); } catch (_e) {} streamStatusChannel = null; }
  clearStreamModerators(); cleanupPodcastRoom(); cleanupAllWebRtcConnections(true);
  ['stream-15min-warning-banner', 'stream-redirect-overlay', 'webrtc-unmute-prompt-btn', 'viewer-mute-toggle-btn'].forEach((id) => document.getElementById(id)?.remove());
  const trackedId = activeViewerTrackedStreamId; activeViewerTrackedStreamId = null;
  if (activeStreamId && canPollNetwork() && trackedId === String(activeStreamId)) {
    try { const { data: sData } = await _supabase.from('live_streams').select('viewers_count,host_email').eq('id', activeStreamId).single(); if (sData && !(state.currentUserEmail && sData.host_email && state.currentUserEmail.toLowerCase() === sData.host_email.toLowerCase())) await _supabase.from('live_streams').update({ viewers_count: Math.max(1, (sData.viewers_count || 1) - 1) }).eq('id', activeStreamId); } catch (e) {}
  }
  document.getElementById('live-fullscreen-modal')?.classList.add('hidden');
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  activeStreamId = null; activeStreamHostEmail = ''; activeStreamTitle = ''; activeStreamMode = 'video'; activePodcastTopic = ''; selectedStreamMode = 'video';
  activeStreamChatParticipants.clear(); activeStreamExpiresAtMs = null; warningShownForStreamId = null; isRedirectingAfterEnd = false;
  isHostMicMuted = false; isHostCamHidden = false;
  loadLiveStreams();
}

window.loadLiveStreams = loadLiveStreams;
window.handlePreLiveCheck = handlePreLiveCheck;
window.closePreLivePreview = closePreLivePreview;
window.selectStreamMode = selectStreamMode;
window.selectMainPreviewCategory = selectMainPreviewCategory;
window.confirmAndStartLiveStream = confirmAndStartLiveStream;
window.setLiveFilter = setLiveFilter;
window.openLiveFullscreen = openLiveFullscreen;
window.closeLiveFullscreen = closeLiveFullscreen;
window.terminateActiveStream = terminateActiveStream;
window.redirectViewerToNextLiveStream = redirectViewerToNextLiveStream;
window.sendLiveChatMessage = sendLiveChatMessage;
window.sendLiveGift = sendLiveGift;
window.subscribeToCreator = subscribeToCreator;
window.sendScreenTapLike = sendScreenTapLike;
window.handlePureLogicLogoClick = handlePureLogicLogoClick;
window.playLiveGiftAnimation = playLiveGiftAnimation;
window.playGiftSound = playGiftSound;
window.openStreamerRankingModal = openStreamerRankingModal;
window.closeStreamerRankingModal = closeStreamerRankingModal;
window.loadMonthlyStreamerRanking = loadMonthlyStreamerRanking;
window.openCreatorStudioModal = openCreatorStudioModal;
window.toggleLiveModerationMenu = toggleLiveModerationMenu;
window.closeLiveModerationMenus = closeLiveModerationMenus;
window.resetLiveInactivityTimer = resetLiveInactivityTimer;
window.getLiveInactivityStatus = () => ({ activeStreamId, activeStreamMode, isHost: inactivityIsHost, idleMs: Date.now() - lastLiveActivityAt, remainingMs: Math.max(0, INACTIVITY_TIMEOUT_MS - (Date.now() - lastLiveActivityAt)) });