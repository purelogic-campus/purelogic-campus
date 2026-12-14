// js/features/live.js • PURE LOGIC Live-Stream (WebRTC + Canvas-Fallback, Mobile-Overlay, Inaktivitäts-Timeout, Creator-Studio & Cheers, Monatsranking, Host/Mod-Controls, Auto-Weiterleitung, Timeout/Ban/Mute, Moderatoren-Rolle, OK-Popup, Geschenke & Sounds, Rubber-Stamp, PC-Chat, Offline-Schutz & direkter Folgen-Button Punkt 47)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import {
    loadStreamModerators,
    isStreamModerator,
    canModerateStream,
    setLiveModerationContext,
    clearStreamModerators,
    subscribeToStreamModerators,
    unsubscribeFromStreamModerators,
    syncModeratorsFromBroadcast,
    openModeratorManagerModal,
    closeModeratorManagerModal
} from './live-moderation.js';
import {
    openCreatorStudioModal,
    closeCreatorStudioModal,
    openCheerTipModal,
    closeCheerTipModal
} from './creator-rewards.js';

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
const LOCAL_TIMEOUTS_KEY = 'pure_logic_stream_timeouts_v1';
const ALLOWED_TIMEOUT_DURATIONS = [10, 30, 60];
const ALLOWED_MUTE_DURATIONS = [10, 30, 60];
const ALLOWED_BAN_OPTIONS = ['1', '3', '6', 'permanent'];

const WEBRTC_ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
];

let localStream = null;
let activeStreamId = null;
let activeStreamHostEmail = '';
let activeViewerTrackedStreamId = null;
let activeStreamExpiresAtMs = null;
let warningShownForStreamId = null;
let selectedMainCategory = '💬 Plaudern';
let selectedSubCategory = 'Allgemein';
let currentActiveFilter = 'Alle';
let viewerInterval = null;
let chatPollInterval = null;
let chatChannel = null;
let streamGridChannel = null;
let streamStatusChannel = null;
let streamModerationChannel = null;
let broadcastInterval = null;
let framePollInterval = null;
let gridPollInterval = null;
let streamLimitCheckInterval = null;
let inactivityCheckInterval = null;
let lastLiveActivityAt = Date.now();
let inactivityWarningShown = false;
let inactivityIsHost = false;
let inactivityBoundModal = null;
let inactivityEventListener = null;
let isFetchingFrame = false;
let isRedirectingAfterEnd = false;
let isHandlingTimeoutRemoval = false;
let redirectToastTimer = null;
let sanctionCountdownInterval = null;
let chatMuteCountdownInterval = null;
let activeChatMuteRecord = null;
let audioCtx = null;
let desktopChatOpacity = 0.6;
let desktopChatCollapsed = false;
let selectedTimeoutDurationMinutes = 10;
let selectedMuteDurationMinutes = 10;
let selectedBanOption = '1';

let webrtcSignalChannel = null;
let myPeerId = null;
let viewerPeerConnection = null;
let viewerRemoteStream = null;
let viewerPendingCandidates = [];
let viewerJoinRetryInterval = null;
let viewerTargetHostPeerId = null;
let isHostMicMuted = false;
let isHostCamHidden = false;
let currentCameraFacingMode = 'user';
const hostPeerConnections = new Map();
const hostPendingCandidates = new Map();

const animatedGiftMsgIds = new Set();
const endedStreamIds = new Set();
const activeStreamChatParticipants = new Set();

const campusGifts = [
    { id: 1, name: 'Kaffee ☕', cost: 10 },
    { id: 2, name: 'Brezel 🥨', cost: 20 },
    { id: 3, name: 'Energiedrink ⚡', cost: 35 },
    { id: 4, name: 'Pizza-Slice 🍕', cost: 50 },
    { id: 5, name: 'Skript 📖', cost: 75 },
    { id: 6, name: 'Club Mate 🧉', cost: 100 },
    { id: 7, name: 'Spickzettel 📝', cost: 150 },
    { id: 8, name: 'Tischrechner 🧮', cost: 200 },
    { id: 9, name: 'Vorlesungs-Stift ✒️', cost: 300 },
    { id: 10, name: 'Mensa-Gutschein 🍔', cost: 450 },
    { id: 11, name: 'Bib-Platz (1. Reihe) 🪑', cost: 600 },
    { id: 12, name: 'Hype Rakete 🚀', cost: 800 },
    { id: 13, name: 'Professoren-Respekt 🎓', cost: 1000 },
    { id: 14, name: 'Goldene Mensa-Card 💳', cost: 1500 },
    { id: 15, name: 'Master-Admin Krone 👑', cost: 2500 }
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
    '💬 Plaudern': ['Allgemein', 'Campus Life', 'Late Night Talk', 'Q&A / Frag mich alles', 'Kaffee & Break'],
    '🎮 Gaming': ['World of Warcraft (WoW)', 'Minecraft', 'League of Legends', 'Valorant', 'Apex Legends', 'GTA V', 'Indie Games'],
    '🎵 Musik': ['Rock / Metal', 'Pop & Charts', 'Hip-Hop / Rap', 'Electronic / Techno', 'Lo-Fi / Chill Beats', 'Akustik / Live Jam'],
    '📚 Lernen': ['Study With Me (Pomodoro)', 'Coding & Programming', 'Mathematik & Statistik', 'Vorbereitung Klausur', 'Fremdsprachen']
};

function escapeAttr(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/'/g, '&#39;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function getLiveFollowButtonLabels() {
    try {
        const lang = (
            localStorage.getItem('pure_logic_lang') ||
            localStorage.getItem('lang') ||
            'de'
        ).toLowerCase();
        const t = window.translations?.[lang] || window.translations?.de || {};
        return {
            follow: t.followBtn || '+ Folgen',
            following: t.followingBtn || '✓ Gefolgt'
        };
    } catch (_e) {
        return {
            follow: '+ Folgen',
            following: '✓ Gefolgt'
        };
    }
}

async function loadCombinedFollowingSet() {
    const followedSet = new Set();
    if (!state.currentUserEmail || !canPollNetwork()) return followedSet;

    try {
        const [{ data: follows }, { data: legacyFollows }] = await Promise.all([
            _supabase.from('follows').select('following_email').eq('follower_email', state.currentUserEmail),
            _supabase.from('user_follows').select('following_email').eq('follower_email', state.currentUserEmail)
        ]);

        if (Array.isArray(follows)) {
            follows.forEach((f) => {
                if (f?.following_email) followedSet.add(String(f.following_email).trim().toLowerCase());
            });
        }
        if (Array.isArray(legacyFollows)) {
            legacyFollows.forEach((f) => {
                if (f?.following_email) followedSet.add(String(f.following_email).trim().toLowerCase());
            });
        }
    } catch (_e) {}

    return followedSet;
}

window.toggleStreamHostFollow = async function(hostEmail, btnEl = null) {
    resetLiveInactivityTimer();
    const cleanHost = String(hostEmail || '').trim();
    if (!cleanHost) return false;

    if (typeof window.handleInlineFollowToggle === 'function') {
        return window.handleInlineFollowToggle(cleanHost, btnEl, { skipFollowingReload: true });
    }
    if (typeof window.toggleFollowUser === 'function') {
        return window.toggleFollowUser(cleanHost, { skipFollowingReload: true });
    }
    return false;
};

function getOrCreatePeerId() {
    if (myPeerId) return myPeerId;
    try {
        const stored = sessionStorage.getItem('pure_logic_webrtc_peer_id');
        if (stored) {
            myPeerId = stored;
            return myPeerId;
        }
        const generated = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
            ? crypto.randomUUID()
            : `peer_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
        sessionStorage.setItem('pure_logic_webrtc_peer_id', generated);
        myPeerId = generated;
    } catch (_e) {
        myPeerId = `peer_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    }
    return myPeerId;
}

function canPollNetwork() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function isLiveTabVisible() {
    const liveTab = document.getElementById('tab-live');
    return Boolean(liveTab && !liveTab.classList.contains('hidden'));
}

function isCurrentUserStreamHost() {
    return Boolean(
        state.currentUserEmail &&
        activeStreamHostEmail &&
        state.currentUserEmail.toLowerCase() === activeStreamHostEmail.toLowerCase()
    );
}

function canCurrentUserModerateStream() {
    return canModerateStream(state.currentUserEmail, activeStreamHostEmail);
}

function syncModerationContext() {
    setLiveModerationContext({
        streamId: activeStreamId,
        hostEmail: activeStreamHostEmail,
        participants: Array.from(activeStreamChatParticipants),
        onModeratorsChanged: refreshChatAndModerationUi,
        onSendSignal: sendWebRtcSignal,
        onUserActivity: resetLiveInactivityTimer
    });
}

window.openLiveModeratorManager = function(prefillEmail = '') {
    syncModerationContext();
    openModeratorManagerModal(prefillEmail, {
        streamId: activeStreamId,
        hostEmail: activeStreamHostEmail,
        participants: Array.from(activeStreamChatParticipants),
        onModeratorsChanged: refreshChatAndModerationUi,
        onSendSignal: sendWebRtcSignal,
        onUserActivity: resetLiveInactivityTimer
    });
};

window.openLiveCheerModal = function() {
    resetLiveInactivityTimer();
    openCheerTipModal(activeStreamId, activeStreamHostEmail, resetLiveInactivityTimer);
};

function renderViewerChatInputBar(hostEmail) {
    const chatInputContainer = document.getElementById('live-chat-input-container');
    if (!chatInputContainer || isCurrentUserStreamHost()) return;

    const finalCanModerate = canCurrentUserModerateStream();
    const prevValue = document.getElementById('live-chat-input')?.value || '';

    chatInputContainer.innerHTML = `
        <div style="display: flex; gap: 6px; margin-bottom: 6px; align-items: center; overflow-x: auto; padding-bottom: 2px; justify-content: center; flex-wrap: wrap;">
            <button type="button" onclick="openGiftsGalleryModal('${escapeAttr(hostEmail)}')" class="btn" style="background: linear-gradient(135deg, #f59e0b, #ec4899); color: #fff; font-size: 10px; font-weight: 900; padding: 6px 12px; border-radius: 16px; border: none; width: auto; margin: 0; cursor: pointer; box-shadow: 0 4px 12px rgba(245,158,11,0.3);">🎁 Geschenke (2× P)</button>
            <button type="button" onclick="openLiveCheerModal()" class="btn" style="background: linear-gradient(135deg, #ec4899, #8b5cf6); color: #fff; font-size: 10px; font-weight: 900; padding: 6px 12px; border-radius: 16px; border: none; width: auto; margin: 0; cursor: pointer; box-shadow: 0 4px 12px rgba(236,72,153,0.3);">💸 Cheer</button>
            ${finalCanModerate ? `
                <span style="background: rgba(16, 185, 129, 0.2); border: 1px solid rgba(16, 185, 129, 0.5); color: #6ee7b7; font-size: 10px; font-weight: 900; padding: 4px 9px; border-radius: 14px;">🛡️ Mod</span>
                <button type="button" onclick="openMuteModal()" class="btn" style="background: rgba(99,102,241,0.28); border: 1px solid #818cf8; color: #fff; font-size: 10px; font-weight: 900; padding: 5px 10px; border-radius: 14px; width: auto; margin: 0; cursor: pointer;">🔇 Mod-Mute</button>
                <button type="button" onclick="openTimeoutModal()" class="btn" style="background: rgba(245,158,11,0.28); border: 1px solid #f59e0b; color: #fff; font-size: 10px; font-weight: 900; padding: 5px 10px; border-radius: 14px; width: auto; margin: 0; cursor: pointer;">⏳ Mod-Timeout</button>
                <button type="button" onclick="openBanModal()" class="btn" style="background: rgba(239,68,68,0.28); border: 1px solid #ef4444; color: #fff; font-size: 10px; font-weight: 900; padding: 5px 10px; border-radius: 14px; width: auto; margin: 0; cursor: pointer;">🚫 Mod-Bann</button>
            ` : ''}
        </div>
        <div style="display: flex; gap: 4px; width: 100%;">
            <input type="text" id="live-chat-input" placeholder="Nachricht in den Chat schreiben..." style="margin: 0; font-size: 11px; padding: 8px 10px; flex: 1;" onkeydown="if(event.key==='Enter') sendLiveChatMessage()">
            <button type="button" id="live-chat-send-btn" class="btn" style="width: auto; margin: 0; padding: 0 12px; font-size: 11px; font-weight: 800;" onclick="sendLiveChatMessage()">Senden</button>
        </div>
    `;

    const restoredInput = document.getElementById('live-chat-input');
    if (restoredInput && prevValue) restoredInput.value = prevValue;

    if (activeChatMuteRecord && isSanctionCurrentlyActive(activeChatMuteRecord, Date.now())) {
        applyViewerChatMuteUi(activeChatMuteRecord);
    }
}

async function refreshChatAndModerationUi() {
    if (!activeStreamId) return;
    renderViewerChatInputBar(activeStreamHostEmail);
    const chatList = document.getElementById('live-chat-messages');
    if (chatList) {
        chatList.innerHTML = `<div id="chat-status-msg" style="color: var(--text-muted); text-align: center; padding: 10px; font-size: 11px;">Chat verbunden 💬</div>`;
        await loadExistingChatMessages(activeStreamId, true);
    }
}

function generateModerationCaseNumber(prefix = 'CASE') {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `${prefix}-${y}${m}${d}-${rand}`;
}

function addMonthsToDate(startDate, monthsCount) {
    const date = new Date(startDate.getTime());
    date.setMonth(date.getMonth() + Number(monthsCount || 1));
    return date;
}

function isSanctionCurrentlyActive(entry, nowMs = Date.now()) {
    if (!entry) return false;
    if (entry.status === 'revoked' || entry.status === 'expired') return false;
    if (entry.action_type === 'ban' && entry.is_permanent) return true;
    if (!entry.expires_at) return false;
    const expMs = new Date(entry.expires_at).getTime();
    return Number.isFinite(expMs) && expMs > nowMs;
}

function readLocalStreamTimeouts() {
    try {
        const raw = localStorage.getItem(LOCAL_TIMEOUTS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        const nowMs = Date.now();
        const active = Array.isArray(parsed)
            ? parsed.filter((entry) => isSanctionCurrentlyActive(entry, nowMs))
            : [];
        if (Array.isArray(parsed) && active.length !== parsed.length) {
            localStorage.setItem(LOCAL_TIMEOUTS_KEY, JSON.stringify(active));
        }
        return active;
    } catch (_e) {
        return [];
    }
}

function writeLocalStreamTimeout(record) {
    if (!record) return;
    try {
        const current = readLocalStreamTimeouts();
        const filtered = current.filter(
            (item) =>
                !(
                    String(item.target_email || '').toLowerCase() === String(record.target_email || '').toLowerCase() &&
                    String(item.action_type || 'timeout') === String(record.action_type || 'timeout') &&
                    (String(item.stream_id || '') === String(record.stream_id || '') ||
                        String(item.host_email || '').toLowerCase() === String(record.host_email || '').toLowerCase())
                )
        );
        filtered.push(record);
        localStorage.setItem(LOCAL_TIMEOUTS_KEY, JSON.stringify(filtered.slice(-100)));
    } catch (_e) {}
}

function formatRemainingTimeoutLabel(expiresAtIso) {
    const diffMs = Math.max(0, new Date(expiresAtIso).getTime() - Date.now());
    if (diffMs <= 0) return 'Abgelaufen';
    const totalSeconds = Math.ceil(diffMs / 1000);
    if (totalSeconds < 60) return `${totalSeconds} Sek.`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    const remSeconds = totalSeconds % 60;
    if (totalMinutes < 60) return `${totalMinutes} Min. ${String(remSeconds).padStart(2, '0')} Sek.`;
    const days = Math.floor(totalMinutes / (60 * 24));
    if (days >= 1) return `${days} ${days === 1 ? 'Tag' : 'Tage'}`;
    const hours = Math.floor(totalMinutes / 60);
    const remMins = totalMinutes % 60;
    return `${hours} Std. ${remMins} Min.`;
}

function formatSanctionDurationText(record) {
    if (!record) return 'Unbekannt';
    if (record.action_type === 'ban') {
        if (record.is_permanent) return 'Permanent (dauerhaft)';
        if (record.duration_months) {
            const m = Number(record.duration_months);
            return `${m} ${m === 1 ? 'Monat' : 'Monate'}`;
        }
        return 'Stream-Bann';
    }
    const mins = Number(record.duration_minutes) || 10;
    return `${mins} Minuten`;
}

function formatSanctionExpiryDate(record) {
    if (!record || record.is_permanent) return 'Unbefristet (Permanent)';
    if (!record.expires_at) return 'Unbekannt';
    const d = new Date(record.expires_at);
    if (Number.isNaN(d.getTime())) return 'Unbekannt';
    return d.toLocaleString('de-AT', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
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
    const borderColor = isBan ? 'rgba(239, 68, 68, 0.7)' : 'rgba(245, 158, 11, 0.7)';
    const headerGradient = isBan
        ? 'linear-gradient(135deg, rgba(220, 38, 38, 0.28), rgba(127, 29, 29, 0.35))'
        : 'linear-gradient(135deg, rgba(245, 158, 11, 0.26), rgba(239, 68, 68, 0.22))';
    const buttonGradient = isBan
        ? 'linear-gradient(135deg, #ef4444, #b91c1c)'
        : 'linear-gradient(135deg, #f59e0b, #ea580c)';

    const modal = document.createElement('div');
    modal.id = 'stream-sanction-confirm-modal';
    modal.setAttribute('role', 'alertdialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'sanction-modal-title');
    modal.setAttribute('aria-describedby', 'sanction-modal-desc');
    modal.style.cssText = 'position: fixed; inset: 0; z-index: 999999; background: rgba(5, 8, 16, 0.94); backdrop-filter: blur(10px); display: flex; align-items: center; justify-content: center; padding: 16px; box-sizing: border-box; overflow-y: auto;';

    modal.innerHTML = `
        <div style="width: 100%; max-width: 480px; background: #0f172a; border: 2px solid ${borderColor}; border-radius: 22px; overflow: hidden; box-shadow: 0 28px 70px rgba(0, 0, 0, 0.9); color: #f8fafc; box-sizing: border-box;">
            <div style="padding: 22px 22px 18px 22px; background: ${headerGradient}; border-bottom: 1px solid ${borderColor}; text-align: center;">
                <div style="font-size: 46px; line-height: 1; margin-bottom: 10px;">${isBan ? '🚫' : '⏳'}</div>
                <h2 id="sanction-modal-title" style="margin: 0 0 6px 0; font-size: 20px; font-weight: 900; color: #ffffff; letter-spacing: -0.3px;">
                    ${isBan ? 'Aus diesem Stream gebannt' : 'Stream-Timeout erhalten'}
                </h2>
                <p id="sanction-modal-desc" style="margin: 0; font-size: 13px; color: #e2e8f0; line-height: 1.45;">
                    Du wurdest von <strong>${escapeHtml(hostName)}</strong> ${isBan ? 'aus diesem Live-Stream gebannt' : 'vorübergehend aus diesem Live-Stream ausgeschlossen'}.
                </p>
            </div>
            <div style="padding: 18px 20px; display: flex; flex-direction: column; gap: 12px;">
                <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px;">
                    <div style="background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(148, 163, 184, 0.2); border-radius: 12px; padding: 10px 12px;">
                        <div style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">Dauer</div>
                        <div style="font-size: 13px; font-weight: 900; color: ${accentColor}; margin-top: 3px;">${escapeHtml(durationText)}</div>
                    </div>
                    <div style="background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(148, 163, 184, 0.2); border-radius: 12px; padding: 10px 12px;">
                        <div style="font-size: 10px; font-weight: 800; color: #94a3b8; text-transform: uppercase;">${isPermanent ? 'Status' : 'Verbleibende Zeit'}</div>
                        <div id="sanction-remaining-countdown" style="font-size: 13px; font-weight: 900; color: #ffffff; margin-top: 3px;">
                            ${isPermanent ? 'Dauerhaft gesperrt' : escapeHtml(formatRemainingTimeoutLabel(record.expires_at))}
                        </div>
                    </div>
                </div>
                ${!isPermanent ? `<div style="font-size: 11px; color: #cbd5e1; text-align: center;">Ablaufzeitpunkt: <strong>${escapeHtml(expiryDateText)}</strong></div>` : ''}
                <div style="background: rgba(239, 68, 68, 0.08); border: 1px solid ${borderColor}; border-radius: 14px; padding: 12px 14px;">
                    <div style="font-size: 10px; font-weight: 900; color: ${accentColor}; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 4px;">Begründung</div>
                    <div style="font-size: 13px; color: #f8fafc; line-height: 1.5; word-break: break-word;">${escapeHtml(reasonText)}</div>
                </div>
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(148, 163, 184, 0.22); border-radius: 12px; padding: 9px 12px;">
                    <div style="min-width: 0;">
                        <div style="font-size: 10px; font-weight: 700; color: #94a3b8;">Fallnummer</div>
                        <div style="font-size: 13px; font-weight: 900; color: #a5b4fc; font-family: monospace;">${escapeHtml(caseNumber)}</div>
                    </div>
                    <button type="button" id="sanction-copy-case-btn" style="background: rgba(99, 102, 241, 0.2); border: 1px solid rgba(129, 140, 248, 0.45); color: #e0e7ff; border-radius: 8px; padding: 6px 10px; font-size: 11px; font-weight: 800; cursor: pointer; white-space: nowrap;">📋 Kopieren</button>
                </div>
                ${isBan ? `<div style="font-size: 11px; color: #94a3b8; line-height: 1.4; text-align: center;">Du kannst mithilfe deiner Fallnummer <strong>${escapeHtml(caseNumber)}</strong> später einen Entbannungsantrag an den Streamer stellen.</div>` : ''}
                <button type="button" id="sanction-confirm-ok-btn" style="width: 100%; margin-top: 4px; padding: 15px 18px; border-radius: 14px; border: none; background: ${buttonGradient}; color: #ffffff; font-size: 15px; font-weight: 900; letter-spacing: 0.3px; cursor: pointer; box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);">OK, verstanden ✓</button>
            </div>
        </div>
    `;

    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            e.stopPropagation();
            document.getElementById('sanction-confirm-ok-btn')?.focus();
        }
    });

    document.body.appendChild(modal);

    const copyBtn = document.getElementById('sanction-copy-case-btn');
    if (copyBtn) {
        copyBtn.onclick = async () => {
            try {
                if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(caseNumber);
                    copyBtn.textContent = '✓ Kopiert';
                    setTimeout(() => { copyBtn.textContent = '📋 Kopieren'; }, 1800);
                }
            } catch (_e) {}
        };
    }

    const okBtn = document.getElementById('sanction-confirm-ok-btn');
    if (okBtn) {
        okBtn.onclick = () => closeStreamSanctionConfirmModal();
        requestAnimationFrame(() => okBtn.focus());
    }

    if (!isPermanent && record.expires_at) {
        sanctionCountdownInterval = setInterval(() => {
            const cdEl = document.getElementById('sanction-remaining-countdown');
            if (!cdEl) {
                clearInterval(sanctionCountdownInterval);
                sanctionCountdownInterval = null;
                return;
            }
            const label = formatRemainingTimeoutLabel(record.expires_at);
            cdEl.textContent = label;
            if (label === 'Abgelaufen') {
                clearInterval(sanctionCountdownInterval);
                sanctionCountdownInterval = null;
            }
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
            const { data } = await _supabase
                .from('users')
                .select('email')
                .ilike('username', handle)
                .limit(1)
                .maybeSingle();

            if (data?.email) return String(data.email).trim().toLowerCase();
        } catch (_e) {}
    }

    for (const participantEmail of activeStreamChatParticipants) {
        if (participantEmail.toLowerCase().split('@')[0] === handle) {
            return participantEmail.toLowerCase();
        }
    }

    return handle;
}

async function checkActiveStreamSanction(streamId, hostEmail, userEmail) {
    const normalizedUser = String(userEmail || '').trim().toLowerCase();
    const normalizedHost = String(hostEmail || '').trim().toLowerCase();
    const normalizedStreamId = String(streamId || '').trim();
    if (!normalizedUser) return null;

    const nowMs = Date.now();
    const localMatches = readLocalStreamTimeouts().filter((entry) => {
        if (entry.action_type !== 'timeout' && entry.action_type !== 'ban') return false;
        if (String(entry.target_email || '').toLowerCase() !== normalizedUser) return false;
        if (!isSanctionCurrentlyActive(entry, nowMs)) return false;
        const sameStream = normalizedStreamId && String(entry.stream_id || '') === normalizedStreamId;
        const sameHost = normalizedHost && String(entry.host_email || '').toLowerCase() === normalizedHost;
        return sameStream || sameHost;
    });

    if (localMatches.length > 0) {
        localMatches.sort((a, b) => {
            if (a.action_type === 'ban' && b.action_type !== 'ban') return -1;
            if (b.action_type === 'ban' && a.action_type !== 'ban') return 1;
            return new Date(b.expires_at || 0).getTime() - new Date(a.expires_at || 0).getTime();
        });
        return localMatches[0];
    }

    if (!canPollNetwork()) return null;

    try {
        const { data, error } = await _supabase
            .from('live_stream_moderations')
            .select('*')
            .eq('target_email', normalizedUser)
            .in('action_type', ['timeout', 'ban'])
            .order('created_at', { ascending: false })
            .limit(20);

        if (error || !Array.isArray(data)) return null;

        const activeMatches = data.filter((row) => {
            if (!isSanctionCurrentlyActive(row, nowMs)) return false;
            const sameStream = normalizedStreamId && String(row.stream_id || '') === normalizedStreamId;
            const sameHost = normalizedHost && String(row.host_email || '').toLowerCase() === normalizedHost;
            return sameStream || sameHost;
        });

        if (activeMatches.length > 0) {
            activeMatches.sort((a, b) => {
                if (a.action_type === 'ban' && b.action_type !== 'ban') return -1;
                if (b.action_type === 'ban' && a.action_type !== 'ban') return 1;
                return new Date(b.expires_at || 0).getTime() - new Date(a.expires_at || 0).getTime();
            });
            writeLocalStreamTimeout(activeMatches[0]);
            return activeMatches[0];
        }
    } catch (_e) {}

    return null;
}

async function checkActiveStreamTimeout(streamId, hostEmail, userEmail) {
    return checkActiveStreamSanction(streamId, hostEmail, userEmail);
}

async function checkActiveChatMute(streamId, hostEmail, userEmail) {
    const normalizedUser = String(userEmail || '').trim().toLowerCase();
    const normalizedHost = String(hostEmail || '').trim().toLowerCase();
    const normalizedStreamId = String(streamId || '').trim();
    if (!normalizedUser) return null;

    const nowMs = Date.now();
    const localMatches = readLocalStreamTimeouts().filter((entry) => {
        if (entry.action_type !== 'mute') return false;
        if (String(entry.target_email || '').toLowerCase() !== normalizedUser) return false;
        if (!isSanctionCurrentlyActive(entry, nowMs)) return false;
        const sameStream = normalizedStreamId && String(entry.stream_id || '') === normalizedStreamId;
        const sameHost = normalizedHost && String(entry.host_email || '').toLowerCase() === normalizedHost;
        return sameStream || sameHost;
    });

    if (localMatches.length > 0) {
        localMatches.sort((a, b) => new Date(b.expires_at || 0).getTime() - new Date(a.expires_at || 0).getTime());
        return localMatches[0];
    }

    if (!canPollNetwork()) return null;

    try {
        const { data, error } = await _supabase
            .from('live_stream_moderations')
            .select('*')
            .eq('target_email', normalizedUser)
            .eq('action_type', 'mute')
            .order('created_at', { ascending: false })
            .limit(10);

        if (error || !Array.isArray(data)) return null;

        const activeMatches = data.filter((row) => {
            if (!isSanctionCurrentlyActive(row, nowMs)) return false;
            const sameStream = normalizedStreamId && String(row.stream_id || '') === normalizedStreamId;
            const sameHost = normalizedHost && String(row.host_email || '').toLowerCase() === normalizedHost;
            return sameStream || sameHost;
        });

        if (activeMatches.length > 0) {
            activeMatches.sort((a, b) => new Date(b.expires_at || 0).getTime() - new Date(a.expires_at || 0).getTime());
            writeLocalStreamTimeout(activeMatches[0]);
            return activeMatches[0];
        }
    } catch (_e) {}

    return null;
}

function clearViewerChatMuteUi() {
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
        input.placeholder = isCurrentUserStreamHost() ? 'Als Host schreiben...' : 'Nachricht in den Chat schreiben...';
        input.style.opacity = '1';
    }
    if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.style.opacity = '1';
    }
}

function applyViewerChatMuteUi(muteRecord) {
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
            banner.style.cssText = 'background: rgba(239, 68, 68, 0.16); border: 1px solid rgba(239, 68, 68, 0.55); color: #fecaca; border-radius: 8px; padding: 6px 10px; font-size: 10px; line-height: 1.35; margin-bottom: 4px; display: flex; justify-content: space-between; align-items: center; gap: 8px;';
            chatInputContainer.prepend(banner);
        }
        const reason = String(muteRecord.reason || 'Chat-Regeln beachten').trim();
        banner.innerHTML = `
            <span>🔇 <strong>Chat-Mute aktiv:</strong> ${escapeHtml(reason)}</span>
            <strong id="live-chat-mute-countdown" style="color: #fca5a5; white-space: nowrap;">${escapeHtml(formatRemainingTimeoutLabel(muteRecord.expires_at))}</strong>
        `;
    }

    updateMuteLabels();
    if (chatMuteCountdownInterval) clearInterval(chatMuteCountdownInterval);
    chatMuteCountdownInterval = setInterval(updateMuteLabels, 1000);
}

async function handleViewerSanctioned(sanctionRecord) {
    if (isHandlingTimeoutRemoval) return;
    isHandlingTimeoutRemoval = true;

    try {
        if (sanctionRecord) writeLocalStreamTimeout(sanctionRecord);
        await closeLiveFullscreen();
        showStreamSanctionConfirmModal(sanctionRecord);
    } finally {
        isHandlingTimeoutRemoval = false;
    }
}

async function handleViewerTimedOut(timeoutRecord) {
    return handleViewerSanctioned(timeoutRecord);
}

function subscribeToStreamModerations(streamId, hostEmail) {
    if (streamModerationChannel) {
        try {
            _supabase.removeChannel(streamModerationChannel);
        } catch (_e) {}
        streamModerationChannel = null;
    }

    const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
    if (!streamId || !myEmail || !canPollNetwork()) return;

    try {
        streamModerationChannel = _supabase
            .channel(`live-stream-mod-${streamId}-${myEmail}`)
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'live_stream_moderations' },
                async (payload) => {
                    const row = payload?.new;
                    if (!row || !['timeout', 'ban', 'mute'].includes(row.action_type)) return;
                    if (String(row.target_email || '').toLowerCase() !== myEmail) return;

                    const sameStream = String(row.stream_id || '') === String(streamId);
                    const sameHost = hostEmail && String(row.host_email || '').toLowerCase() === String(hostEmail).toLowerCase();
                    if (!sameStream && !sameHost) return;

                    if (isSanctionCurrentlyActive(row, Date.now())) {
                        if (row.action_type === 'mute') {
                            applyViewerChatMuteUi(row);
                        } else {
                            await handleViewerSanctioned(row);
                        }
                    }
                }
            )
            .subscribe();
    } catch (_e) {}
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
    modal.style.cssText = 'position: fixed; inset: 0; background: rgba(9, 13, 22, 0.92); z-index: 30000; display: flex; align-items: center; justify-content: center; padding: 16px; backdrop-filter: blur(6px);';

    modal.innerHTML = `
        <div class="container-box" style="width: 100%; max-width: 440px; border: 1px solid rgba(245, 158, 11, 0.45); box-shadow: 0 20px 50px rgba(0,0,0,0.85);">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
                <h3 id="stream-timeout-modal-title" style="font-size: 16px; font-weight: 900; color: #f59e0b; margin: 0;">⏳ Zuschauer-Timeout vergeben</h3>
                <button type="button" onclick="closeTimeoutModal()" aria-label="Timeout-Fenster schließen" style="background: rgba(255,255,255,0.08); border: 1px solid var(--border); color: var(--text); width: 30px; height: 30px; border-radius: 50%; cursor: pointer; font-weight: 900;">✕</button>
            </div>
            <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 12px; line-height: 1.4;">Schließt den Zuschauer vorübergehend aus deinem Live-Stream aus. Dauer und Begründung sind Pflichtangaben.</p>
            <label for="timeout-target-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Betroffener Zuschauer (E-Mail oder @Benutzername):</label>
            <input type="text" id="timeout-target-input" list="timeout-participants-datalist" placeholder="z. B. user@uni.ac.at oder @username" style="margin-bottom: 10px;">
            <datalist id="timeout-participants-datalist"></datalist>
            <div style="font-size: 11px; font-weight: 700; color: var(--text-muted); margin-bottom: 6px;">Timeout-Dauer wählen:</div>
            <div id="timeout-duration-group" style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px;">
                <button type="button" data-timeout-mins="10" onclick="selectTimeoutDuration(10)" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 900; cursor: pointer; background: rgba(245,158,11,0.24); border: 2px solid #f59e0b; color: #fff;">10 Min.</button>
                <button type="button" data-timeout-mins="30" onclick="selectTimeoutDuration(30)" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 800; cursor: pointer; background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text);">30 Min.</button>
                <button type="button" data-timeout-mins="60" onclick="selectTimeoutDuration(60)" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 800; cursor: pointer; background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text);">60 Min.</button>
            </div>
            <label for="timeout-reason-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Pflichtbegründung:</label>
            <textarea id="timeout-reason-input" rows="3" placeholder="Warum wird dieser Zuschauer ausgeschlossen? (Pflichtfeld)" style="resize: none; margin-bottom: 6px;"></textarea>
            <div id="timeout-form-error" class="hidden" role="alert" style="font-size: 11px; color: #ef4444; font-weight: 700; margin-bottom: 10px;"></div>
            <div style="display: flex; gap: 8px; margin-top: 6px;">
                <button type="button" onclick="submitStreamTimeout()" class="btn" style="margin-top: 0; background: linear-gradient(135deg, #f59e0b, #ef4444); color: #fff; font-weight: 900;">⏳ Timeout aussprechen</button>
                <button type="button" onclick="closeTimeoutModal()" class="btn btn-secondary" style="margin-top: 0; width: auto;">Abbrechen</button>
            </div>
        </div>
    `;

    modal.addEventListener('click', (e) => { if (e.target === modal) closeTimeoutModal(); });
    document.body.appendChild(modal);
    return modal;
}

export function selectTimeoutDuration(minutes) {
    const mins = ALLOWED_TIMEOUT_DURATIONS.includes(Number(minutes)) ? Number(minutes) : 10;
    selectedTimeoutDurationMinutes = mins;

    document.querySelectorAll('#timeout-duration-group button[data-timeout-mins]').forEach((btn) => {
        const isSelected = Number(btn.getAttribute('data-timeout-mins')) === mins;
        btn.style.background = isSelected ? 'rgba(245,158,11,0.24)' : 'var(--surface-subtle)';
        btn.style.border = isSelected ? '2px solid #f59e0b' : '1px solid var(--border)';
        btn.style.color = isSelected ? '#fff' : 'var(--text)';
        btn.style.fontWeight = isSelected ? '900' : '800';
    });
}

export function openTimeoutModal(prefillTargetEmail = '') {
    resetLiveInactivityTimer();
    if (!canCurrentUserModerateStream()) {
        alert('Nur der Streamer oder ernannte Moderatoren können einen Timeout vergeben.');
        return;
    }

    const modal = ensureTimeoutModalInDom();
    const targetInput = document.getElementById('timeout-target-input');
    const reasonInput = document.getElementById('timeout-reason-input');
    const errorBox = document.getElementById('timeout-form-error');
    const datalist = document.getElementById('timeout-participants-datalist');

    if (datalist) {
        datalist.innerHTML = '';
        Array.from(activeStreamChatParticipants).forEach((email) => {
            if (!state.currentUserEmail || email.toLowerCase() !== state.currentUserEmail.toLowerCase()) {
                const opt = document.createElement('option');
                opt.value = email;
                datalist.appendChild(opt);
            }
        });
    }

    if (targetInput) targetInput.value = prefillTargetEmail || '';
    if (reasonInput) reasonInput.value = '';
    if (errorBox) {
        errorBox.textContent = '';
        errorBox.classList.add('hidden');
    }

    selectTimeoutDuration(10);
    modal.classList.remove('hidden');

    requestAnimationFrame(() => {
        if (prefillTargetEmail && reasonInput) reasonInput.focus();
        else if (targetInput) targetInput.focus();
    });
}

export function closeTimeoutModal() {
    document.getElementById('stream-timeout-modal')?.classList.add('hidden');
}

export async function submitStreamTimeout() {
    resetLiveInactivityTimer();
    const targetRaw = document.getElementById('timeout-target-input')?.value.trim() || '';
    const reason = document.getElementById('timeout-reason-input')?.value.trim() || '';
    const errorBox = document.getElementById('timeout-form-error');

    const showErr = (msg) => {
        if (errorBox) {
            errorBox.textContent = msg;
            errorBox.classList.remove('hidden');
        } else {
            alert(msg);
        }
    };

    if (!canCurrentUserModerateStream() || !activeStreamId) {
        showErr('Keine Berechtigung oder kein aktiver Stream vorhanden.');
        return;
    }
    if (!targetRaw) {
        showErr('Bitte gib die E-Mail-Adresse oder den @Benutzernamen des Zuschauers ein.');
        return;
    }
    if (!reason || reason.length < 3) {
        showErr('Bitte gib eine gültige Pflichtbegründung (mind. 3 Zeichen) ein.');
        return;
    }
    if (!validateInputOrAlert(reason)) return;

    const resolvedTarget = await resolveTargetUserEmail(targetRaw);
    if (!resolvedTarget) {
        showErr('Zuschauer konnte nicht eindeutig erkannt werden.');
        return;
    }
    if (state.currentUserEmail && resolvedTarget.toLowerCase() === state.currentUserEmail.toLowerCase()) {
        showErr('Du kannst dir keinen eigenen Timeout geben.');
        return;
    }
    if (activeStreamHostEmail && resolvedTarget.toLowerCase() === activeStreamHostEmail.toLowerCase()) {
        showErr('Der Host des Streams kann keinen Timeout erhalten.');
        return;
    }
    if (!isCurrentUserStreamHost() && isStreamModerator(resolvedTarget, activeStreamHostEmail)) {
        showErr('Ein anderer Moderator kann nur vom Streamer sanktioniert werden.');
        return;
    }

    const durationMins = ALLOWED_TIMEOUT_DURATIONS.includes(selectedTimeoutDurationMinutes) ? selectedTimeoutDurationMinutes : 10;
    const nowIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + durationMins * 60 * 1000).toISOString();
    const caseNumber = generateModerationCaseNumber('TO');

    const moderationRecord = {
        id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `to_${Date.now()}`,
        case_number: caseNumber,
        stream_id: String(activeStreamId),
        host_email: String(activeStreamHostEmail || state.currentUserEmail || '').toLowerCase(),
        moderator_email: String(state.currentUserEmail || '').toLowerCase(),
        target_email: resolvedTarget,
        action_type: 'timeout',
        duration_minutes: durationMins,
        reason,
        created_at: nowIso,
        expires_at: expiresAtIso
    };

    writeLocalStreamTimeout(moderationRecord);

    if (canPollNetwork()) {
        try {
            const { error } = await _supabase.from('live_stream_moderations').insert([moderationRecord]);
            if (error && isNetworkError(error)) renderOfflineBanner(true);
        } catch (_dbErr) {}

        try {
            await _supabase.from('live_chat_messages').insert([
                {
                    id: crypto.randomUUID(),
                    stream_id: activeStreamId,
                    sender_email: state.currentUserEmail,
                    message_text: `⏳ ${resolvedTarget.split('@')[0]} wurde für ${durationMins} Min. aus dem Stream ausgeschlossen. (Grund: ${escapeHtml(reason)})`,
                    created_at: nowIso
                }
            ]);
        } catch (_chatErr) {}
    }

    sendWebRtcSignal({
        type: 'user-timeout',
        action_type: 'timeout',
        streamId: String(activeStreamId),
        stream_id: String(activeStreamId),
        targetEmail: resolvedTarget,
        target_email: resolvedTarget,
        hostEmail: moderationRecord.host_email,
        host_email: moderationRecord.host_email,
        duration_minutes: durationMins,
        reason,
        expires_at: expiresAtIso,
        case_number: caseNumber
    });

    closeTimeoutModal();
    alert(`⏳ Timeout über ${durationMins} Minuten gegen ${resolvedTarget} ausgesprochen (Fall-Nr.: ${caseNumber}).`);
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
    modal.style.cssText = 'position: fixed; inset: 0; background: rgba(9, 13, 22, 0.92); z-index: 30000; display: flex; align-items: center; justify-content: center; padding: 16px; backdrop-filter: blur(6px);';

    modal.innerHTML = `
        <div class="container-box" style="width: 100%; max-width: 440px; border: 1px solid rgba(129, 140, 248, 0.55); box-shadow: 0 20px 50px rgba(0,0,0,0.85);">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
                <h3 id="stream-mute-modal-title" style="font-size: 16px; font-weight: 900; color: #818cf8; margin: 0;">🔇 Chat-Stummschaltung (Mute)</h3>
                <button type="button" onclick="closeMuteModal()" aria-label="Mute-Fenster schließen" style="background: rgba(255,255,255,0.08); border: 1px solid var(--border); color: var(--text); width: 30px; height: 30px; border-radius: 50%; cursor: pointer; font-weight: 900;">✕</button>
            </div>
            <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 12px; line-height: 1.4;">Schaltet den Zuschauer vorübergehend im Live-Chat stumm. Der Stream bleibt weiter sichtbar.</p>
            <label for="mute-target-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Betroffener Zuschauer (E-Mail oder @Benutzername):</label>
            <input type="text" id="mute-target-input" list="mute-participants-datalist" placeholder="z. B. user@uni.ac.at oder @username" style="margin-bottom: 10px;">
            <datalist id="mute-participants-datalist"></datalist>
            <div style="font-size: 11px; font-weight: 700; color: var(--text-muted); margin-bottom: 6px;">Mute-Dauer wählen:</div>
            <div id="mute-duration-group" style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px;">
                <button type="button" data-mute-mins="10" onclick="selectMuteDuration(10)" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 900; cursor: pointer; background: rgba(99,102,241,0.28); border: 2px solid #818cf8; color: #fff;">10 Min.</button>
                <button type="button" data-mute-mins="30" onclick="selectMuteDuration(30)" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 800; cursor: pointer; background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text);">30 Min.</button>
                <button type="button" data-mute-mins="60" onclick="selectMuteDuration(60)" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 800; cursor: pointer; background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text);">60 Min.</button>
            </div>
            <label for="mute-reason-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Begründung:</label>
            <textarea id="mute-reason-input" rows="2" placeholder="Grund für die Chat-Stummschaltung (z. B. Spam im Chat)" style="resize: none; margin-bottom: 6px;"></textarea>
            <div id="mute-form-error" class="hidden" role="alert" style="font-size: 11px; color: #ef4444; font-weight: 700; margin-bottom: 10px;"></div>
            <div style="display: flex; gap: 8px; margin-top: 6px;">
                <button type="button" onclick="submitStreamMute()" class="btn" style="margin-top: 0; background: linear-gradient(135deg, #6366f1, #4f46e5); color: #fff; font-weight: 900;">🔇 Stummschalten</button>
                <button type="button" onclick="closeMuteModal()" class="btn btn-secondary" style="margin-top: 0; width: auto;">Abbrechen</button>
            </div>
        </div>
    `;

    modal.addEventListener('click', (e) => { if (e.target === modal) closeMuteModal(); });
    document.body.appendChild(modal);
    return modal;
}

export function selectMuteDuration(minutes) {
    const mins = ALLOWED_MUTE_DURATIONS.includes(Number(minutes)) ? Number(minutes) : 10;
    selectedMuteDurationMinutes = mins;

    document.querySelectorAll('#mute-duration-group button[data-mute-mins]').forEach((btn) => {
        const isSelected = Number(btn.getAttribute('data-mute-mins')) === mins;
        btn.style.background = isSelected ? 'rgba(99,102,241,0.28)' : 'var(--surface-subtle)';
        btn.style.border = isSelected ? '2px solid #818cf8' : '1px solid var(--border)';
        btn.style.color = isSelected ? '#fff' : 'var(--text)';
        btn.style.fontWeight = isSelected ? '900' : '800';
    });
}

export function openMuteModal(prefillTargetEmail = '') {
    resetLiveInactivityTimer();
    if (!canCurrentUserModerateStream()) {
        alert('Nur der Streamer oder ernannte Moderatoren können Zuschauer im Chat stummschalten.');
        return;
    }

    const modal = ensureMuteModalInDom();
    const targetInput = document.getElementById('mute-target-input');
    const reasonInput = document.getElementById('mute-reason-input');
    const errorBox = document.getElementById('mute-form-error');
    const datalist = document.getElementById('mute-participants-datalist');

    if (datalist) {
        datalist.innerHTML = '';
        Array.from(activeStreamChatParticipants).forEach((email) => {
            if (!state.currentUserEmail || email.toLowerCase() !== state.currentUserEmail.toLowerCase()) {
                const opt = document.createElement('option');
                opt.value = email;
                datalist.appendChild(opt);
            }
        });
    }

    if (targetInput) targetInput.value = prefillTargetEmail || '';
    if (reasonInput) reasonInput.value = '';
    if (errorBox) {
        errorBox.textContent = '';
        errorBox.classList.add('hidden');
    }

    selectMuteDuration(10);
    modal.classList.remove('hidden');

    requestAnimationFrame(() => {
        if (prefillTargetEmail && reasonInput) reasonInput.focus();
        else if (targetInput) targetInput.focus();
    });
}

export function closeMuteModal() {
    document.getElementById('stream-mute-modal')?.classList.add('hidden');
}

export async function submitStreamMute() {
    resetLiveInactivityTimer();
    const targetRaw = document.getElementById('mute-target-input')?.value.trim() || '';
    const reasonInput = document.getElementById('mute-reason-input')?.value.trim() || '';
    const reason = reasonInput || 'Chat-Stummschaltung durch Moderation';
    const errorBox = document.getElementById('mute-form-error');

    const showErr = (msg) => {
        if (errorBox) {
            errorBox.textContent = msg;
            errorBox.classList.remove('hidden');
        } else {
            alert(msg);
        }
    };

    if (!canCurrentUserModerateStream() || !activeStreamId) {
        showErr('Keine Berechtigung oder kein aktiver Stream vorhanden.');
        return;
    }
    if (!targetRaw) {
        showErr('Bitte gib die E-Mail-Adresse oder den @Benutzernamen des Zuschauers ein.');
        return;
    }
    if (!validateInputOrAlert(reason)) return;

    const resolvedTarget = await resolveTargetUserEmail(targetRaw);
    if (!resolvedTarget) {
        showErr('Zuschauer konnte nicht eindeutig erkannt werden.');
        return;
    }
    if (state.currentUserEmail && resolvedTarget.toLowerCase() === state.currentUserEmail.toLowerCase()) {
        showErr('Du kannst dich nicht selbst stummschalten.');
        return;
    }
    if (activeStreamHostEmail && resolvedTarget.toLowerCase() === activeStreamHostEmail.toLowerCase()) {
        showErr('Der Host des Streams kann nicht stummgeschaltet werden.');
        return;
    }
    if (!isCurrentUserStreamHost() && isStreamModerator(resolvedTarget, activeStreamHostEmail)) {
        showErr('Ein anderer Moderator kann nur vom Streamer stummgeschaltet werden.');
        return;
    }

    const durationMins = ALLOWED_MUTE_DURATIONS.includes(selectedMuteDurationMinutes) ? selectedMuteDurationMinutes : 10;
    const nowIso = new Date().toISOString();
    const expiresAtIso = new Date(Date.now() + durationMins * 60 * 1000).toISOString();
    const caseNumber = generateModerationCaseNumber('MUTE');

    const moderationRecord = {
        id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `mute_${Date.now()}`,
        case_number: caseNumber,
        stream_id: String(activeStreamId),
        host_email: String(activeStreamHostEmail || state.currentUserEmail || '').toLowerCase(),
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
        try {
            const { error } = await _supabase.from('live_stream_moderations').insert([moderationRecord]);
            if (error && isNetworkError(error)) renderOfflineBanner(true);
        } catch (_dbErr) {}

        try {
            await _supabase.from('live_chat_messages').insert([
                {
                    id: crypto.randomUUID(),
                    stream_id: activeStreamId,
                    sender_email: state.currentUserEmail,
                    message_text: `🔇 ${resolvedTarget.split('@')[0]} wurde für ${durationMins} Min. im Chat stummgeschaltet. (Grund: ${escapeHtml(reason)})`,
                    created_at: nowIso
                }
            ]);
        } catch (_chatErr) {}
    }

    sendWebRtcSignal({
        type: 'user-mute',
        action_type: 'mute',
        streamId: String(activeStreamId),
        stream_id: String(activeStreamId),
        targetEmail: resolvedTarget,
        target_email: resolvedTarget,
        hostEmail: moderationRecord.host_email,
        host_email: moderationRecord.host_email,
        duration_minutes: durationMins,
        reason,
        expires_at: expiresAtIso,
        case_number: caseNumber
    });

    closeMuteModal();
    alert(`🔇 Chat-Mute über ${durationMins} Minuten gegen ${resolvedTarget} aktiviert (Fall-Nr.: ${caseNumber}).`);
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
    modal.style.cssText = 'position: fixed; inset: 0; background: rgba(9, 13, 22, 0.92); z-index: 30000; display: flex; align-items: center; justify-content: center; padding: 16px; backdrop-filter: blur(6px);';

    modal.innerHTML = `
        <div class="container-box" style="width: 100%; max-width: 450px; border: 1px solid rgba(239, 68, 68, 0.55); box-shadow: 0 20px 50px rgba(0,0,0,0.85);">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
                <h3 id="stream-ban-modal-title" style="font-size: 16px; font-weight: 900; color: #ef4444; margin: 0;">🚫 Zuschauer bannen</h3>
                <button type="button" onclick="closeBanModal()" aria-label="Bann-Fenster schließen" style="background: rgba(255,255,255,0.08); border: 1px solid var(--border); color: var(--text); width: 30px; height: 30px; border-radius: 50%; cursor: pointer; font-weight: 900;">✕</button>
            </div>
            <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 12px; line-height: 1.4;">Sperrt den Zuschauer dauerhaft oder für mehrere Monate aus deinen Live-Streams und vergibt eine eindeutige Fallnummer.</p>
            <label for="ban-target-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Betroffener Zuschauer (E-Mail oder @Benutzername):</label>
            <input type="text" id="ban-target-input" list="ban-participants-datalist" placeholder="z. B. user@uni.ac.at oder @username" style="margin-bottom: 10px;">
            <datalist id="ban-participants-datalist"></datalist>
            <div style="font-size: 11px; font-weight: 700; color: var(--text-muted); margin-bottom: 6px;">Bann-Dauer wählen:</div>
            <div id="ban-duration-group" style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-bottom: 12px;">
                <button type="button" data-ban-option="1" onclick="selectBanOption('1')" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 900; cursor: pointer; background: rgba(239,68,68,0.24); border: 2px solid #ef4444; color: #fff;">1 Monat</button>
                <button type="button" data-ban-option="3" onclick="selectBanOption('3')" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 800; cursor: pointer; background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text);">3 Monate</button>
                <button type="button" data-ban-option="6" onclick="selectBanOption('6')" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 800; cursor: pointer; background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text);">6 Monate</button>
                <button type="button" data-ban-option="permanent" onclick="selectBanOption('permanent')" style="padding: 9px 6px; border-radius: 10px; font-size: 12px; font-weight: 800; cursor: pointer; background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text);">Permanent</button>
            </div>
            <label for="ban-reason-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Pflichtbegründung:</label>
            <textarea id="ban-reason-input" rows="3" placeholder="Warum wird dieser Zuschauer gebannt? (Pflichtfeld)" style="resize: none; margin-bottom: 6px;"></textarea>
            <div id="ban-form-error" class="hidden" role="alert" style="font-size: 11px; color: #ef4444; font-weight: 700; margin-bottom: 10px;"></div>
            <div style="display: flex; gap: 8px; margin-top: 6px;">
                <button type="button" onclick="submitStreamBan()" class="btn" style="margin-top: 0; background: linear-gradient(135deg, #ef4444, #991b1b); color: #fff; font-weight: 900;">🚫 Bann aussprechen</button>
                <button type="button" onclick="closeBanModal()" class="btn btn-secondary" style="margin-top: 0; width: auto;">Abbrechen</button>
            </div>
        </div>
    `;

    modal.addEventListener('click', (e) => { if (e.target === modal) closeBanModal(); });
    document.body.appendChild(modal);
    return modal;
}

export function selectBanOption(optionValue) {
    const normalized = ALLOWED_BAN_OPTIONS.includes(String(optionValue)) ? String(optionValue) : '1';
    selectedBanOption = normalized;

    document.querySelectorAll('#ban-duration-group button[data-ban-option]').forEach((btn) => {
        const isSelected = String(btn.getAttribute('data-ban-option')) === normalized;
        btn.style.background = isSelected ? 'rgba(239,68,68,0.24)' : 'var(--surface-subtle)';
        btn.style.border = isSelected ? '2px solid #ef4444' : '1px solid var(--border)';
        btn.style.color = isSelected ? '#fff' : 'var(--text)';
        btn.style.fontWeight = isSelected ? '900' : '800';
    });
}

export function openBanModal(prefillTargetEmail = '') {
    resetLiveInactivityTimer();
    if (!canCurrentUserModerateStream()) {
        alert('Nur der Streamer oder ernannte Moderatoren können einen Bann verhängen.');
        return;
    }

    const modal = ensureBanModalInDom();
    const targetInput = document.getElementById('ban-target-input');
    const reasonInput = document.getElementById('ban-reason-input');
    const errorBox = document.getElementById('ban-form-error');
    const datalist = document.getElementById('ban-participants-datalist');

    if (datalist) {
        datalist.innerHTML = '';
        Array.from(activeStreamChatParticipants).forEach((email) => {
            if (!state.currentUserEmail || email.toLowerCase() !== state.currentUserEmail.toLowerCase()) {
                const opt = document.createElement('option');
                opt.value = email;
                datalist.appendChild(opt);
            }
        });
    }

    if (targetInput) targetInput.value = prefillTargetEmail || '';
    if (reasonInput) reasonInput.value = '';
    if (errorBox) {
        errorBox.textContent = '';
        errorBox.classList.add('hidden');
    }

    selectBanOption('1');
    modal.classList.remove('hidden');

    requestAnimationFrame(() => {
        if (prefillTargetEmail && reasonInput) reasonInput.focus();
        else if (targetInput) targetInput.focus();
    });
}

export function closeBanModal() {
    document.getElementById('stream-ban-modal')?.classList.add('hidden');
}

export async function submitStreamBan() {
    resetLiveInactivityTimer();
    const targetRaw = document.getElementById('ban-target-input')?.value.trim() || '';
    const reason = document.getElementById('ban-reason-input')?.value.trim() || '';
    const errorBox = document.getElementById('ban-form-error');

    const showErr = (msg) => {
        if (errorBox) {
            errorBox.textContent = msg;
            errorBox.classList.remove('hidden');
        } else {
            alert(msg);
        }
    };

    if (!canCurrentUserModerateStream() || !activeStreamId) {
        showErr('Keine Berechtigung oder kein aktiver Stream vorhanden.');
        return;
    }
    if (!targetRaw) {
        showErr('Bitte gib die E-Mail-Adresse oder den @Benutzernamen des Zuschauers ein.');
        return;
    }
    if (!reason || reason.length < 3) {
        showErr('Bitte gib eine gültige Pflichtbegründung (mind. 3 Zeichen) ein.');
        return;
    }
    if (!validateInputOrAlert(reason)) return;

    const resolvedTarget = await resolveTargetUserEmail(targetRaw);
    if (!resolvedTarget) {
        showErr('Zuschauer konnte nicht eindeutig erkannt werden.');
        return;
    }
    if (state.currentUserEmail && resolvedTarget.toLowerCase() === state.currentUserEmail.toLowerCase()) {
        showErr('Du kannst dich nicht selbst bannen.');
        return;
    }
    if (activeStreamHostEmail && resolvedTarget.toLowerCase() === activeStreamHostEmail.toLowerCase()) {
        showErr('Der Host des Streams kann nicht gebannt werden.');
        return;
    }
    if (!isCurrentUserStreamHost() && isStreamModerator(resolvedTarget, activeStreamHostEmail)) {
        showErr('Ein anderer Moderator kann nur vom Streamer gebannt werden.');
        return;
    }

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
        stream_id: String(activeStreamId),
        host_email: String(activeStreamHostEmail || state.currentUserEmail || '').toLowerCase(),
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
        try {
            const { error } = await _supabase.from('live_stream_moderations').insert([moderationRecord]);
            if (error && isNetworkError(error)) renderOfflineBanner(true);
        } catch (_dbErr) {}

        try {
            await _supabase.from('live_chat_messages').insert([
                {
                    id: crypto.randomUUID(),
                    stream_id: activeStreamId,
                    sender_email: state.currentUserEmail,
                    message_text: `🚫 ${resolvedTarget.split('@')[0]} wurde ${durationLabel} aus dem Stream gebannt. (Fall-Nr.: ${escapeHtml(caseNumber)} • Grund: ${escapeHtml(reason)})`,
                    created_at: nowIso
                }
            ]);
        } catch (_chatErr) {}
    }

    sendWebRtcSignal({
        type: 'user-ban',
        action_type: 'ban',
        streamId: String(activeStreamId),
        stream_id: String(activeStreamId),
        targetEmail: resolvedTarget,
        target_email: resolvedTarget,
        hostEmail: moderationRecord.host_email,
        host_email: moderationRecord.host_email,
        duration_months: durationMonths,
        is_permanent: isPermanent,
        reason,
        expires_at: expiresAtIso,
        case_number: caseNumber
    });

    closeBanModal();
    alert(`🚫 Bann (${durationLabel}) gegen ${resolvedTarget} verhängt!\nEindeutige Fallnummer: ${caseNumber}`);
}

function removeInactivityWarningBanner() {
    document.getElementById('stream-inactivity-warning-banner')?.remove();
}

function showOrUpdateInactivityWarningBanner(remainingSeconds, isHostSession) {
    const playerContainer = document.getElementById('live-stream-player-container') || document.body;
    if (!playerContainer) return;

    const secs = Math.max(1, Math.ceil(remainingSeconds));
    let banner = document.getElementById('stream-inactivity-warning-banner');

    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'stream-inactivity-warning-banner';
        banner.className = 'live-player-warning-banner';
        banner.setAttribute('role', 'alert');
        banner.style.cssText = `position: ${playerContainer === document.body ? 'fixed' : 'absolute'}; top: 62px; left: 50%; transform: translateX(-50%); z-index: 99999; max-width: 92%; background: rgba(146, 64, 14, 0.96); color: #fff; border: 2px solid #fbbf24; border-radius: 12px; padding: 10px 14px; font-size: 12px; font-weight: 800; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65); display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;`;
        playerContainer.appendChild(banner);
    }

    const msgText = isHostSession
        ? `💤 Inaktivität erkannt: Dein Live-Stream wird in <strong>${secs} Sek.</strong> beendet.`
        : `💤 Inaktivität erkannt: Deine Live-Session wird in <strong>${secs} Sek.</strong> getrennt.`;
    const btnLabel = isHostSession ? 'Ich bin noch aktiv ✓' : 'Weiter zuschauen ✓';

    banner.innerHTML = `<span>${msgText}</span><button type="button" id="stream-inactivity-confirm-btn" style="background: #fbbf24; color: #0f172a; border: none; border-radius: 8px; padding: 5px 10px; font-size: 11px; font-weight: 900; cursor: pointer; white-space: nowrap;">${btnLabel}</button>`;
    const confirmBtn = banner.querySelector('#stream-inactivity-confirm-btn');
    if (confirmBtn) {
        confirmBtn.onclick = (e) => {
            e.stopPropagation();
            resetLiveInactivityTimer();
        };
    }
}

export function resetLiveInactivityTimer() {
    lastLiveActivityAt = Date.now();
    inactivityWarningShown = false;
    removeInactivityWarningBanner();
}

function stopLiveInactivityWatch() {
    if (inactivityCheckInterval) {
        clearInterval(inactivityCheckInterval);
        inactivityCheckInterval = null;
    }
    if (inactivityBoundModal && inactivityEventListener) {
        ['pointerdown', 'keydown', 'touchstart', 'input'].forEach((evt) => {
            inactivityBoundModal.removeEventListener(evt, inactivityEventListener, true);
        });
    }
    inactivityBoundModal = null;
    inactivityEventListener = null;
    inactivityWarningShown = false;
    removeInactivityWarningBanner();
}

function startLiveInactivityWatch(streamId, isHostSession) {
    stopLiveInactivityWatch();
    inactivityIsHost = Boolean(isHostSession);
    lastLiveActivityAt = Date.now();
    inactivityWarningShown = false;

    const modal = document.getElementById('live-fullscreen-modal');
    if (modal) {
        inactivityBoundModal = modal;
        inactivityEventListener = (event) => {
            if (!activeStreamId) return;
            const target = event?.target;
            if (target instanceof Element && target.closest('#stream-inactivity-warning-banner') && target.id !== 'stream-inactivity-confirm-btn') {
                return;
            }
            resetLiveInactivityTimer();
        };
        ['pointerdown', 'keydown', 'touchstart', 'input'].forEach((evt) => {
            modal.addEventListener(evt, inactivityEventListener, true);
        });
    }

    inactivityCheckInterval = setInterval(async () => {
        if (!activeStreamId || String(activeStreamId) !== String(streamId)) {
            stopLiveInactivityWatch();
            return;
        }
        const idleMs = Date.now() - lastLiveActivityAt;
        const remainingMs = INACTIVITY_TIMEOUT_MS - idleMs;

        if (remainingMs <= 0) {
            const wasHost = inactivityIsHost;
            stopLiveInactivityWatch();
            if (wasHost) {
                await runScheduledStreamTermination(String(streamId), 'inactivity');
            } else {
                alert('Deine Live-Stream-Session wurde nach 30 Minuten Inaktivität automatisch getrennt.');
                await closeLiveFullscreen();
            }
            return;
        }

        if (remainingMs <= INACTIVITY_WARNING_MS) {
            inactivityWarningShown = true;
            showOrUpdateInactivityWarningBanner(remainingMs / 1000, inactivityIsHost);
        } else if (inactivityWarningShown) {
            inactivityWarningShown = false;
            removeInactivityWarningBanner();
        }
    }, 1000);
}

async function awardHostLogicPoints(hostEmail, pointsToAdd) {
    const delta = Number(pointsToAdd) || 0;
    if (!hostEmail || delta <= 0 || !canPollNetwork()) return;

    try {
        const { data: hostData } = await _supabase
            .from('users')
            .select('logic_score')
            .eq('email', hostEmail)
            .maybeSingle();

        if (hostData) {
            const nextScore = (Number(hostData.logic_score) || 0) + delta;
            await _supabase.from('users').update({ logic_score: nextScore }).eq('email', hostEmail);
            if (state.currentUserEmail && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase()) {
                const scoreBadge = document.getElementById('score');
                if (scoreBadge) scoreBadge.textContent = `${nextScore} P`;
                const pointsPageBadge = document.getElementById('points-page-score-badge');
                if (pointsPageBadge) pointsPageBadge.textContent = `${nextScore} P`;
            }
        }
    } catch (_err) {}
}

function ensureLiveRankingButtonInLiveTab() {
    const startBtn = document.getElementById('start-stream-btn');
    if (!startBtn || !startBtn.parentElement) return;

    if (!document.getElementById('open-creator-studio-btn')) {
        const studioBtn = document.createElement('button');
        studioBtn.id = 'open-creator-studio-btn';
        studioBtn.type = 'button';
        studioBtn.className = 'btn btn-secondary';
        studioBtn.textContent = '💎 Studio';
        studioBtn.title = 'Creator-Studio, Partner-Level & Prämien öffnen';
        studioBtn.style.cssText = 'width: auto; margin: 0 6px 0 0; padding: 6px 10px; font-size: 11px; flex-shrink: 0;';
        studioBtn.onclick = () => openCreatorStudioModal();
        startBtn.parentElement.insertBefore(studioBtn, startBtn);
    }

    if (!document.getElementById('open-streamer-ranking-btn')) {
        const btn = document.createElement('button');
        btn.id = 'open-streamer-ranking-btn';
        btn.type = 'button';
        btn.className = 'btn btn-secondary';
        btn.textContent = '🏆 Ranking';
        btn.title = 'Monatliches Streamer-Ranking öffnen';
        btn.style.cssText = 'width: auto; margin: 0 6px 0 0; padding: 6px 10px; font-size: 11px; flex-shrink: 0;';
        btn.onclick = () => openStreamerRankingModal();
        startBtn.parentElement.insertBefore(btn, startBtn);
    }
}

export function openStreamerRankingModal() {
    let modal = document.getElementById('streamer-ranking-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'streamer-ranking-modal';
        modal.className = 'hidden';
        modal.style.cssText = 'position: fixed; inset: 0; background: rgba(9, 13, 22, 0.92); z-index: 10050; display: flex; align-items: center; justify-content: center; padding: 14px; backdrop-filter: blur(6px);';
        modal.innerHTML = `
            <div class="container-box" style="width: 100%; max-width: 520px; max-height: 85vh; display: flex; flex-direction: column; overflow: hidden;">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px;">
                    <h3 style="font-size: 16px; font-weight: 900; color: #f59e0b; margin: 0;">🎥 Monatliches Streamer-Ranking</h3>
                    <button type="button" onclick="closeStreamerRankingModal()" aria-label="Streamer-Ranking schließen" style="background: rgba(255,255,255,0.08); border: 1px solid var(--border); color: var(--text); width: 30px; height: 30px; border-radius: 50%; cursor: pointer; font-weight: 900;">✕</button>
                </div>
                <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 10px; line-height: 1.4;">Punkte-Regeln: <strong>❤️ Like = 1 P</strong> • <strong>🎁 Geschenk/Cheer = 2× Punkte</strong> • <strong>⭐ Abo = 5.000 P</strong></p>
                <div id="live-modal-streamer-ranking-list" style="flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 2px;">
                    <p style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 16px;">Lade Monatsranking...</p>
                </div>
            </div>
        `;
        modal.addEventListener('click', (e) => { if (e.target === modal) closeStreamerRankingModal(); });
        document.body.appendChild(modal);
    }

    modal.classList.remove('hidden');
    loadMonthlyStreamerRanking(document.getElementById('live-modal-streamer-ranking-list'));
}

export function closeStreamerRankingModal() {
    document.getElementById('streamer-ranking-modal')?.classList.add('hidden');
}

export async function loadMonthlyStreamerRanking(targetContainer = null) {
    const container = targetContainer || document.getElementById('monthly-streamer-ranking-list') || document.getElementById('live-modal-streamer-ranking-list');
    if (!container) return;

    if (!canPollNetwork()) {
        container.innerHTML = '<p style="color: var(--text-muted); font-size: 12px;">Offline – Monatsranking kann aktuell nicht geladen werden.</p>';
        return;
    }

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const monthStartIso = monthStart.toISOString();
    const monthLabel = now.toLocaleDateString('de-AT', { month: 'long', year: 'numeric' });
    container.innerHTML = `<p style="color: var(--text-muted); font-size: 12px;">Berechne Streamer-Ranking (${escapeHtml(monthLabel)})...</p>`;

    try {
        const [{ data: streams }, { data: giftMessages }, { data: subs }, { data: users }] = await Promise.all([
            _supabase.from('live_streams').select('id, host_email, likes_count, viewers_count, created_at').gte('created_at', monthStartIso),
            _supabase.from('live_chat_messages').select('stream_id, message_text, created_at').gte('created_at', monthStartIso).or('message_text.ilike.%🎁%GESENDET%,message_text.ilike.%💸%CHEER%'),
            _supabase.from('channel_subscriptions').select('creator_email, subscriber_email, monthly_points, expires_at'),
            _supabase.from('users').select('email, full_name, username, avatar_url')
        ]);

        const statsByHost = new Map();
        const streamHostMap = new Map();

        const ensureHostStats = (rawEmail) => {
            const key = String(rawEmail || '').trim().toLowerCase();
            if (!key) return null;
            if (!statsByHost.has(key)) {
                statsByHost.set(key, { email: key, likesCount: 0, giftsCount: 0, giftCoins: 0, giftDoublePoints: 0, subsCount: 0, subsPoints: 0, streamsCount: 0, peakViewers: 0, totalPoints: 0 });
            }
            return statsByHost.get(key);
        };

        (streams || []).forEach((s) => {
            if (!s?.host_email) return;
            const hostKey = String(s.host_email).trim().toLowerCase();
            if (s.id) streamHostMap.set(String(s.id), hostKey);
            const entry = ensureHostStats(hostKey);
            if (!entry) return;
            entry.likesCount += Math.max(0, Number(s.likes_count) || 0);
            entry.streamsCount += 1;
            entry.peakViewers = Math.max(entry.peakViewers, Number(s.viewers_count) || 0);
        });

        (giftMessages || []).forEach((msg) => {
            const hostKey = streamHostMap.get(String(msg.stream_id));
            if (!hostKey) return;
            const entry = ensureHostStats(hostKey);
            if (!entry) return;
            const costMatch = String(msg.message_text || '').match(/\((\d+)\s*P\)/i);
            const giftCost = costMatch ? Math.max(0, parseInt(costMatch[1], 10) || 0) : 0;
            entry.giftsCount += 1;
            entry.giftCoins += giftCost;
            entry.giftDoublePoints += giftCost * 2;
        });

        const monthStartMs = monthStart.getTime();
        const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
        (subs || []).forEach((sub) => {
            if (!sub?.creator_email) return;
            const expMs = sub.expires_at ? new Date(sub.expires_at).getTime() : 0;
            const estStartMs = expMs ? expMs - thirtyDaysMs : 0;
            if (expMs && expMs < monthStartMs) return;
            if (estStartMs && estStartMs < monthStartMs && expMs < now.getTime()) return;
            const entry = ensureHostStats(sub.creator_email);
            if (!entry) return;
            entry.subsCount += 1;
            entry.subsPoints += SUBSCRIPTION_RANKING_POINTS;
        });

        const userLookup = new Map();
        (users || []).forEach((u) => { if (u?.email) userLookup.set(String(u.email).toLowerCase(), u); });

        const ranked = Array.from(statsByHost.values())
            .map((entry) => ({ ...entry, totalPoints: entry.likesCount + entry.giftDoublePoints + entry.subsPoints }))
            .sort((a, b) => (b.totalPoints !== a.totalPoints ? b.totalPoints - a.totalPoints : b.likesCount !== a.likesCount ? b.likesCount - a.likesCount : b.peakViewers - a.peakViewers));

        if (ranked.length === 0) {
            container.innerHTML = `<p style="color: var(--text-muted); font-size: 12px;">Im ${escapeHtml(monthLabel)} wurden noch keine Streamer-Punkte gesammelt. Starte einen Live-Stream! 🔴</p>`;
            return;
        }

        container.innerHTML = `<div style="font-size: 10px; font-weight: 800; color: var(--text-muted); margin-bottom: 4px;">Zeitraum: ${escapeHtml(monthLabel)} • ❤️ 1 P | 🎁/💸 2× Punkte | ⭐ 5.000 P/Abo</div>`;

        ranked.forEach((item, index) => {
            const rank = index + 1;
            const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
            const user = userLookup.get(item.email);
            const displayName = user?.full_name || user?.username || item.email.split('@')[0];
            const avatar = user?.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(item.email)}`;
            const isMe = state.currentUserEmail && state.currentUserEmail.toLowerCase() === item.email;

            const row = document.createElement('div');
            row.style.cssText = `display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 12px; background: ${isMe ? 'rgba(245, 158, 11, 0.14)' : 'rgba(255, 255, 255, 0.03)'}; border: 1px solid ${rank === 1 ? 'rgba(245, 158, 11, 0.5)' : isMe ? 'rgba(245, 158, 11, 0.4)' : 'var(--border)'}; cursor: pointer;`;
            row.onclick = () => { if (typeof window.openPublicProfile === 'function') window.openPublicProfile(item.email); };
            row.innerHTML = `
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
                    <div style="display: flex; align-items: center; gap: 8px; min-width: 0;">
                        <span style="font-size: 14px; font-weight: 900; min-width: 26px; text-align: center;">${medal}</span>
                        <img src="${avatar}" alt="${escapeAttr(displayName)}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover; border: 1px solid var(--border); flex-shrink: 0;">
                        <div style="min-width: 0;">
                            <div style="font-size: 12px; font-weight: 800; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(displayName)} ${isMe ? '<span style="color:#f59e0b; font-size:10px;">(Du)</span>' : ''}</div>
                            <div style="font-size: 10px; color: var(--text-muted);">${item.streamsCount} ${item.streamsCount === 1 ? 'Stream' : 'Streams'} • Peak ${item.peakViewers} 👥</div>
                        </div>
                    </div>
                    <div style="font-size: 13px; font-weight: 900; color: #f59e0b; white-space: nowrap;">${item.totalPoints.toLocaleString('de-AT')} P</div>
                </div>
                <div style="display: flex; flex-wrap: wrap; gap: 6px; font-size: 10px; color: var(--text-muted);">
                    <span class="campus-badge">❤️ ${item.likesCount} Likes (${item.likesCount} P)</span>
                    <span class="campus-badge accent">🎁 ${item.giftsCount} Geschenke/Cheers (2× = ${item.giftDoublePoints.toLocaleString('de-AT')} P)</span>
                    <span class="campus-badge warning">⭐ ${item.subsCount} Abos (${item.subsPoints.toLocaleString('de-AT')} P)</span>
                </div>
            `;
            container.appendChild(row);
        });
    } catch (err) {
        console.error('Fehler beim Laden des monatlichen Streamer-Rankings:', err);
        container.innerHTML = '<p style="color: #ef4444; font-size: 12px;">Fehler beim Laden des Monatsrankings.</p>';
    }
}

function updateWebRtcBadge(label, isConnected = false) {
    const badge = document.getElementById('webrtc-connection-badge');
    if (!badge) return;
    badge.textContent = label;
    if (isConnected) {
        badge.style.background = 'rgba(16, 185, 129, 0.25)';
        badge.style.borderColor = '#10b981';
        badge.style.color = '#6ee7b7';
    } else {
        badge.style.background = 'rgba(99, 102, 241, 0.25)';
        badge.style.borderColor = '#818cf8';
        badge.style.color = '#c7d2fe';
    }
}

function sendWebRtcSignal(payload) {
    if (!webrtcSignalChannel) return;
    try {
        webrtcSignalChannel.send({ type: 'broadcast', event: 'webrtc-signal', payload });
    } catch (err) {
        console.warn('WebRTC Signal-Sendefehler:', err);
    }
}

async function flushPendingIceCandidates(pc, queue) {
    if (!pc || !pc.remoteDescription || !Array.isArray(queue) || queue.length === 0) return;
    while (queue.length > 0) {
        const cand = queue.shift();
        try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch (_err) {}
    }
}

function closeHostPeerConnection(viewerId) {
    const pc = hostPeerConnections.get(viewerId);
    if (pc) {
        try { pc.ontrack = null; pc.onicecandidate = null; pc.onconnectionstatechange = null; pc.close(); } catch (_e) {}
        hostPeerConnections.delete(viewerId);
    }
    hostPendingCandidates.delete(viewerId);
    if (hostPeerConnections.size === 0) state.peerConnection = null;
}

function cleanupAllWebRtcConnections(notifyLeave = false) {
    if (viewerJoinRetryInterval) {
        clearInterval(viewerJoinRetryInterval);
        viewerJoinRetryInterval = null;
    }
    if (notifyLeave && webrtcSignalChannel && myPeerId) {
        sendWebRtcSignal({ type: 'viewer-leave', from: myPeerId });
    }
    if (viewerPeerConnection) {
        try { viewerPeerConnection.ontrack = null; viewerPeerConnection.onicecandidate = null; viewerPeerConnection.onconnectionstatechange = null; viewerPeerConnection.close(); } catch (_e) {}
        viewerPeerConnection = null;
    }
    viewerRemoteStream = null;
    viewerPendingCandidates = [];
    viewerTargetHostPeerId = null;

    Array.from(hostPeerConnections.keys()).forEach((vId) => closeHostPeerConnection(vId));
    hostPeerConnections.clear();
    hostPendingCandidates.clear();

    if (webrtcSignalChannel) {
        try { _supabase.removeChannel(webrtcSignalChannel); } catch (_e) {}
        webrtcSignalChannel = null;
    }

    state.peerConnection = null;
    state.liveSignalChannel = null;
    state.activePeerStreamId = null;
    state.isStreamingBroadcaster = false;
    state.broadcasterStream = null;
}

async function createHostPeerForViewer(viewerId) {
    if (!viewerId || !localStream || typeof RTCPeerConnection === 'undefined') return;
    closeHostPeerConnection(viewerId);

    const pc = new RTCPeerConnection({ iceServers: WEBRTC_ICE_SERVERS });
    hostPeerConnections.set(viewerId, pc);
    hostPendingCandidates.set(viewerId, []);
    state.peerConnection = pc;

    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    pc.onicecandidate = (event) => {
        if (event.candidate) {
            sendWebRtcSignal({ type: 'ice', to: viewerId, from: getOrCreatePeerId(), candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate });
        }
    };
    pc.onconnectionstatechange = () => {
        const connState = pc.connectionState;
        if (connState === 'connected') {
            updateWebRtcBadge(`WebRTC HD (${hostPeerConnections.size})`, true);
        } else if (connState === 'failed' || connState === 'closed' || connState === 'disconnected') {
            closeHostPeerConnection(viewerId);
            updateWebRtcBadge(hostPeerConnections.size > 0 ? `WebRTC HD (${hostPeerConnections.size})` : 'Live bereit', hostPeerConnections.size > 0);
        }
    };

    try {
        const offer = await pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false });
        await pc.setLocalDescription(offer);
        sendWebRtcSignal({ type: 'offer', to: viewerId, from: getOrCreatePeerId(), sdp: pc.localDescription });
    } catch (err) {
        console.warn('Host WebRTC Offer-Fehler:', err);
        closeHostPeerConnection(viewerId);
    }
}

function showViewerUnmuteOverlay(viewerVideo) {
    const playerContainer = document.getElementById('live-stream-player-container');
    if (!playerContainer || !viewerVideo) return;

    let unmuteBtn = document.getElementById('webrtc-unmute-prompt-btn');
    if (!unmuteBtn) {
        unmuteBtn = document.createElement('button');
        unmuteBtn.id = 'webrtc-unmute-prompt-btn';
        unmuteBtn.type = 'button';
        unmuteBtn.textContent = '🔊 Ton aktivieren';
        unmuteBtn.style.cssText = 'position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); z-index: 99999; background: rgba(15, 23, 42, 0.9); color: #fff; border: 2px solid #818cf8; border-radius: 999px; padding: 8px 16px; font-size: 12px; font-weight: 900; cursor: pointer; box-shadow: 0 8px 24px rgba(0,0,0,0.6);';
        unmuteBtn.onclick = (e) => {
            e.stopPropagation();
            resetLiveInactivityTimer();
            viewerVideo.muted = false;
            state.isStreamMuted = false;
            viewerVideo.play().catch(() => {});
            unmuteBtn.remove();
            const toggleBtn = document.getElementById('viewer-mute-toggle-btn');
            if (toggleBtn) toggleBtn.textContent = '🔊';
        };
        playerContainer.appendChild(unmuteBtn);
    }
}

function ensureViewerAudioToggleButton() {
    const playerContainer = document.getElementById('live-stream-player-container');
    if (!playerContainer) return;

    let toggleBtn = document.getElementById('viewer-mute-toggle-btn');
    if (!toggleBtn) {
        toggleBtn = document.createElement('button');
        toggleBtn.id = 'viewer-mute-toggle-btn';
        toggleBtn.type = 'button';
        toggleBtn.title = 'Stream-Ton umschalten';
        toggleBtn.setAttribute('aria-label', 'Stream-Ton umschalten');
        toggleBtn.textContent = state.isStreamMuted ? '🔇' : '🔊';
        toggleBtn.style.cssText = 'position: absolute; bottom: 16px; right: 16px; z-index: 99998; width: 38px; height: 38px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.28); background: rgba(15, 23, 42, 0.85); color: #fff; font-size: 16px; cursor: pointer; display: flex; align-items: center; justify-content: center; box-shadow: 0 4px 14px rgba(0,0,0,0.5);';
        toggleBtn.onclick = (e) => {
            e.stopPropagation();
            resetLiveInactivityTimer();
            const viewerVideo = document.getElementById('active-webrtc-viewer-video');
            if (!viewerVideo) return;
            viewerVideo.muted = !viewerVideo.muted;
            state.isStreamMuted = viewerVideo.muted;
            toggleBtn.textContent = viewerVideo.muted ? '🔇' : '🔊';
            if (!viewerVideo.muted) document.getElementById('webrtc-unmute-prompt-btn')?.remove();
            viewerVideo.play().catch(() => {});
        };
        playerContainer.appendChild(toggleBtn);
    }
}

function startViewerWebRtcPeer() {
    if (typeof RTCPeerConnection === 'undefined') return null;
    if (viewerPeerConnection) {
        try { viewerPeerConnection.close(); } catch (_e) {}
    }
    viewerPendingCandidates = [];
    viewerRemoteStream = new MediaStream();

    const pc = new RTCPeerConnection({ iceServers: WEBRTC_ICE_SERVERS });
    viewerPeerConnection = pc;
    state.peerConnection = pc;

    pc.ontrack = (event) => {
        const viewerVideo = document.getElementById('active-webrtc-viewer-video');
        const statusMsg = document.getElementById('webrtc-status-msg');
        if (!viewerVideo) return;

        if (event.streams && event.streams[0]) viewerRemoteStream = event.streams[0];
        else if (event.track) viewerRemoteStream.addTrack(event.track);

        if (viewerVideo.srcObject !== viewerRemoteStream) viewerVideo.srcObject = viewerRemoteStream;
        viewerVideo.style.display = 'block';
        viewerVideo.muted = Boolean(state.isStreamMuted);
        if (statusMsg) statusMsg.remove();

        if (viewerJoinRetryInterval) {
            clearInterval(viewerJoinRetryInterval);
            viewerJoinRetryInterval = null;
        }
        ensureViewerAudioToggleButton();
        updateWebRtcBadge('WebRTC HD ⚡', true);

        const playPromise = viewerVideo.play();
        if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {
                viewerVideo.muted = true;
                state.isStreamMuted = true;
                viewerVideo.play().catch(() => {});
                showViewerUnmuteOverlay(viewerVideo);
                const toggleBtn = document.getElementById('viewer-mute-toggle-btn');
                if (toggleBtn) toggleBtn.textContent = '🔇';
            });
        }
    };

    pc.onicecandidate = (event) => {
        if (event.candidate && viewerTargetHostPeerId) {
            sendWebRtcSignal({ type: 'ice', to: viewerTargetHostPeerId, from: getOrCreatePeerId(), candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate });
        }
    };

    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') updateWebRtcBadge('WebRTC HD ⚡', true);
        else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            updateWebRtcBadge('Fallback-Stream 📡', false);
            const viewerVideo = document.getElementById('active-webrtc-viewer-video');
            if (viewerVideo && pc.connectionState === 'failed') viewerVideo.style.display = 'none';
        }
    };

    return pc;
}

function initWebRtcSignaling(streamId, isHost) {
    cleanupAllWebRtcConnections(false);
    if (!streamId || !canPollNetwork()) return;

    const peerId = getOrCreatePeerId();
    state.activePeerStreamId = streamId;
    state.isStreamingBroadcaster = Boolean(isHost);
    if (isHost) state.broadcasterStream = localStream;

    const channel = _supabase.channel(`live-webrtc-${streamId}`, { config: { broadcast: { self: false } } });
    webrtcSignalChannel = channel;
    state.liveSignalChannel = channel;

    channel.on('broadcast', { event: 'webrtc-signal' }, async ({ payload }) => {
        if (!payload || !activeStreamId || String(activeStreamId) !== String(streamId)) return;
        if (payload.to && payload.to !== peerId) return;

        if (isHost) {
            if (payload.type === 'viewer-join' && payload.from) {
                await createHostPeerForViewer(payload.from);
                return;
            }
            if (payload.type === 'answer' && payload.from && payload.sdp) {
                const pc = hostPeerConnections.get(payload.from);
                if (!pc) return;
                try {
                    await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
                    await flushPendingIceCandidates(pc, hostPendingCandidates.get(payload.from));
                } catch (err) { console.warn('Host setRemoteDescription Fehler:', err); }
                return;
            }
            if (payload.type === 'ice' && payload.from && payload.candidate) {
                const pc = hostPeerConnections.get(payload.from);
                if (!pc) return;
                if (pc.remoteDescription) {
                    try { await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch (_e) {}
                } else {
                    const q = hostPendingCandidates.get(payload.from) || [];
                    q.push(payload.candidate);
                    hostPendingCandidates.set(payload.from, q);
                }
                return;
            }
            if (payload.type === 'viewer-leave' && payload.from) {
                closeHostPeerConnection(payload.from);
                return;
            }
        } else {
            if (payload.type === 'moderator-updated') {
                if (Array.isArray(payload.moderators)) {
                    syncModeratorsFromBroadcast(activeStreamHostEmail, payload.moderators);
                } else {
                    await loadStreamModerators(activeStreamHostEmail);
                }
                await refreshChatAndModerationUi();
                return;
            }
            if (payload.type === 'user-mute') {
                const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
                const target = String(payload.targetEmail || payload.target_email || '').toLowerCase();
                if (myEmail && target === myEmail) {
                    applyViewerChatMuteUi({ ...payload, action_type: 'mute', target_email: target, host_email: payload.host_email || payload.hostEmail || activeStreamHostEmail, stream_id: payload.stream_id || payload.streamId || String(streamId) });
                }
                return;
            }
            if (payload.type === 'user-timeout' || payload.type === 'user-ban') {
                const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
                const target = String(payload.targetEmail || payload.target_email || '').toLowerCase();
                if (myEmail && target === myEmail) {
                    await handleViewerSanctioned({
                        ...payload,
                        action_type: payload.action_type || (payload.type === 'user-ban' ? 'ban' : 'timeout'),
                        target_email: target,
                        host_email: payload.host_email || payload.hostEmail || activeStreamHostEmail,
                        stream_id: payload.stream_id || payload.streamId || String(streamId)
                    });
                }
                return;
            }
            if (payload.type === 'stream-ended') {
                await handleActiveStreamEnded(streamId, payload.reason || 'host');
                return;
            }
            if (payload.type === 'host-ready' && payload.from) {
                viewerTargetHostPeerId = payload.from;
                sendWebRtcSignal({ type: 'viewer-join', to: payload.from, from: peerId });
                return;
            }
            if (payload.type === 'offer' && payload.from && payload.sdp) {
                viewerTargetHostPeerId = payload.from;
                const pc = startViewerWebRtcPeer();
                if (!pc) return;
                try {
                    await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
                    await flushPendingIceCandidates(pc, viewerPendingCandidates);
                    const answer = await pc.createAnswer();
                    await pc.setLocalDescription(answer);
                    sendWebRtcSignal({ type: 'answer', to: payload.from, from: peerId, sdp: pc.localDescription });
                } catch (err) { console.warn('Viewer WebRTC Answer-Fehler:', err); }
                return;
            }
            if (payload.type === 'ice' && payload.candidate) {
                const pc = viewerPeerConnection;
                if (!pc) return;
                if (pc.remoteDescription) {
                    try { await pc.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch (_e) {}
                } else {
                    viewerPendingCandidates.push(payload.candidate);
                }
            }
        }
    });

    channel.subscribe((status) => {
        if (status !== 'SUBSCRIBED') return;
        if (isHost) {
            updateWebRtcBadge('WebRTC bereit 📡', true);
            sendWebRtcSignal({ type: 'host-ready', from: peerId });
        } else {
            updateWebRtcBadge('Verbinde WebRTC...', false);
            sendWebRtcSignal({ type: 'viewer-join', from: peerId });

            let retryCount = 0;
            if (viewerJoinRetryInterval) clearInterval(viewerJoinRetryInterval);
            viewerJoinRetryInterval = setInterval(() => {
                retryCount += 1;
                const viewerVideo = document.getElementById('active-webrtc-viewer-video');
                const alreadyPlaying = Boolean(viewerVideo && viewerVideo.style.display === 'block' && viewerVideo.srcObject);
                if (alreadyPlaying || retryCount > 5 || !activeStreamId) {
                    clearInterval(viewerJoinRetryInterval);
                    viewerJoinRetryInterval = null;
                    return;
                }
                sendWebRtcSignal({ type: 'viewer-join', from: peerId });
            }, 3500);
        }
    });
}

function subscribeToActiveStreamStatus(streamId) {
    if (streamStatusChannel) {
        try { _supabase.removeChannel(streamStatusChannel); } catch (_e) {}
        streamStatusChannel = null;
    }
    if (!streamId || !canPollNetwork()) return;

    streamStatusChannel = _supabase
        .channel(`live-stream-status-${streamId}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_streams', filter: `id=eq.${streamId}` }, async (payload) => {
            const updated = payload?.new;
            if (!updated || !activeStreamId || String(activeStreamId) !== String(streamId)) return;
            const isHost = Boolean(state.currentUserEmail) && Boolean(updated.host_email) && state.currentUserEmail.toLowerCase() === updated.host_email.toLowerCase();
            if (!isHost && isStreamEnded(updated, Date.now())) {
                await handleActiveStreamEnded(streamId, 'host');
                return;
            }
            const vSpan = document.getElementById('live-viewer-count');
            if (vSpan && updated.viewers_count !== undefined) vSpan.textContent = Math.max(1, Number(updated.viewers_count) || 1);
            const lSpan = document.getElementById('live-likes-count-num');
            if (lSpan && updated.likes_count !== undefined) lSpan.textContent = updated.likes_count || 0;
        })
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'live_streams', filter: `id=eq.${streamId}` }, async () => {
            if (!activeStreamId || String(activeStreamId) !== String(streamId)) return;
            await handleActiveStreamEnded(streamId, 'host');
        })
        .subscribe();
}

function showStreamRedirectOverlay(nextStream, reason = 'host') {
    const playerContainer = document.getElementById('live-stream-player-container');
    if (!playerContainer || !nextStream) return;

    document.getElementById('stream-redirect-overlay')?.remove();
    if (redirectToastTimer) {
        clearTimeout(redirectToastTimer);
        redirectToastTimer = null;
    }

    const hostLabel = nextStream.host_email ? `@${nextStream.host_email.split('@')[0]}` : 'nächstem Streamer';
    const titleLabel = nextStream.title || nextStream.category || 'Live-Stream';
    const reasonPrefix = reason === 'already-ended' ? '⏹️ Dieser Stream war bereits beendet' : '⏹️ Vorheriger Stream wurde beendet';

    const banner = document.createElement('div');
    banner.id = 'stream-redirect-overlay';
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'position: absolute; top: 62px; left: 50%; transform: translateX(-50%); z-index: 99999; max-width: 92%; background: rgba(15, 23, 42, 0.94); color: #fff; border: 2px solid #818cf8; border-radius: 14px; padding: 10px 16px; font-size: 12px; font-weight: 800; box-shadow: 0 12px 30px rgba(0, 0, 0, 0.7); display: flex; align-items: center; gap: 10px; backdrop-filter: blur(8px);';
    banner.innerHTML = `<span>${reasonPrefix} • Weitergeleitet zu <strong>${escapeHtml(hostLabel)}</strong> (${escapeHtml(titleLabel)}) 🚀</span><button type="button" onclick="this.parentElement.remove()" aria-label="Hinweis schließen" style="background: rgba(255,255,255,0.14); border: none; color: #fff; border-radius: 6px; padding: 3px 8px; font-size: 11px; font-weight: 900; cursor: pointer;">✕</button>`;

    playerContainer.appendChild(banner);
    redirectToastTimer = setTimeout(() => {
        banner.remove();
        redirectToastTimer = null;
    }, 4500);
}

function cleanupResourcesBeforeStreamSwitch() {
    if (viewerInterval) { clearInterval(viewerInterval); viewerInterval = null; }
    if (chatPollInterval) { clearInterval(chatPollInterval); chatPollInterval = null; }
    if (framePollInterval) { clearInterval(framePollInterval); framePollInterval = null; }
    isFetchingFrame = false;

    if (chatChannel) { try { _supabase.removeChannel(chatChannel); } catch (_e) {} chatChannel = null; }
    if (streamStatusChannel) { try { _supabase.removeChannel(streamStatusChannel); } catch (_e) {} streamStatusChannel = null; }
    if (streamModerationChannel) { try { _supabase.removeChannel(streamModerationChannel); } catch (_e) {} streamModerationChannel = null; }
    unsubscribeFromStreamModerators();

    stopLiveInactivityWatch();
    clearViewerChatMuteUi();
    cleanupAllWebRtcConnections(true);

    document.getElementById('stream-15min-warning-banner')?.remove();
    document.getElementById('webrtc-unmute-prompt-btn')?.remove();
    document.getElementById('viewer-mute-toggle-btn')?.remove();
    document.getElementById('stream-redirect-overlay')?.remove();
}

async function handleActiveStreamEnded(endedId, reason = 'host') {
    if (!endedId || !activeStreamId || String(activeStreamId) !== String(endedId) || isRedirectingAfterEnd) return;
    isRedirectingAfterEnd = true;
    endedStreamIds.add(String(endedId));
    try {
        await redirectViewerToNextLiveStream(String(endedId), reason);
    } finally {
        isRedirectingAfterEnd = false;
    }
}

window.toggleHostMicrophone = function() {
    resetLiveInactivityTimer();
    if (!localStream) return;
    isHostMicMuted = !isHostMicMuted;
    localStream.getAudioTracks().forEach((track) => { track.enabled = !isHostMicMuted; });
    const micBtn = document.getElementById('host-mic-toggle-btn');
    if (micBtn) {
        micBtn.textContent = isHostMicMuted ? '🔇 Mikro aus' : '🎤 Mikro an';
        micBtn.style.background = isHostMicMuted ? 'rgba(239, 68, 68, 0.25)' : 'rgba(255, 255, 255, 0.1)';
    }
};

window.toggleHostCamera = function() {
    resetLiveInactivityTimer();
    if (!localStream) return;
    isHostCamHidden = !isHostCamHidden;
    localStream.getVideoTracks().forEach((track) => { track.enabled = !isHostCamHidden; });
    const camBtn = document.getElementById('host-cam-toggle-btn');
    if (camBtn) {
        camBtn.textContent = isHostCamHidden ? '🚫 Kamera aus' : '📷 Kamera an';
        camBtn.style.background = isHostCamHidden ? 'rgba(239, 68, 68, 0.25)' : 'rgba(255, 255, 255, 0.1)';
    }
};

window.switchHostCamera = async function() {
    resetLiveInactivityTimer();
    if (!localStream || !navigator.mediaDevices?.getUserMedia) return;
    const nextFacing = currentCameraFacingMode === 'user' ? 'environment' : 'user';
    try {
        const newVideoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        const newVideoTrack = newVideoStream.getVideoTracks()[0];
        if (!newVideoTrack) return;

        currentCameraFacingMode = nextFacing;
        newVideoTrack.enabled = !isHostCamHidden;
        localStream.getVideoTracks().forEach((t) => { localStream.removeTrack(t); t.stop(); });
        localStream.addTrack(newVideoTrack);

        const hostVidEl = document.getElementById('active-web-rtc-video');
        if (hostVidEl) {
            hostVidEl.srcObject = localStream;
            hostVidEl.play().catch(() => {});
        }
        for (const pc of hostPeerConnections.values()) {
            const videoSender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
            if (videoSender) await videoSender.replaceTrack(newVideoTrack);
        }
    } catch (err) {
        console.warn('Kamera-Wechsel nicht unterstützt:', err);
        alert('Kamera konnte auf diesem Gerät nicht gewechselt werden.');
    }
};

function applyStreamFrameToViewer(frameSrc) {
    if (!frameSrc || typeof frameSrc !== 'string' || !frameSrc.startsWith('data:image/')) return;
    const imgEl = document.getElementById('active-stream-image-view');
    const statusMsg = document.getElementById('webrtc-status-msg');
    if (imgEl) {
        imgEl.style.display = 'block';
        imgEl.src = frameSrc;
    }
    if (statusMsg) statusMsg.remove();
}

function isStreamEnded(stream, nowMs = Date.now()) {
    if (!stream) return false;
    const sId = stream.id ? String(stream.id) : '';
    if (sId && endedStreamIds.has(sId)) return true;
    if (stream.is_ended === true || stream.status === 'ended' || stream.stream_url === 'ended') return true;
    if (stream.expires_at) {
        const expMs = new Date(stream.expires_at).getTime();
        if (Number.isFinite(expMs) && expMs <= nowMs) return true;
    }
    return false;
}

function showFifteenMinuteWarningBanner() {
    const playerContainer = document.getElementById('live-stream-player-container') || document.body;
    if (!playerContainer || document.getElementById('stream-15min-warning-banner')) return;

    const banner = document.createElement('div');
    banner.id = 'stream-15min-warning-banner';
    banner.className = 'live-player-warning-banner';
    banner.style.cssText = `position: ${playerContainer === document.body ? 'fixed' : 'absolute'}; top: 64px; left: 50%; transform: translateX(-50%); z-index: 99999; max-width: 92%; background: rgba(127, 29, 29, 0.96); color: #fff; border: 2px solid #fca5a5; border-radius: 12px; padding: 10px 16px; font-size: 12px; font-weight: 800; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65); display: flex; align-items: center; gap: 10px;`;
    banner.innerHTML = `<span>⏳ Hinweis: Dein Stream wird in <strong>15 Minuten</strong> automatisch beendet (max. 12 Stunden Laufzeit).</span><button type="button" onclick="this.parentElement.remove()" style="background: rgba(255,255,255,0.18); border: none; color: #fff; border-radius: 6px; padding: 3px 8px; font-size: 11px; font-weight: 900; cursor: pointer;">OK</button>`;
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
        if (remainingMs <= WARNING_BEFORE_END_MS && remainingMs > 0) {
            if (warningShownForStreamId !== String(streamId)) {
                warningShownForStreamId = String(streamId);
                showFifteenMinuteWarningBanner();
            }
        }
        if (remainingMs <= 0) {
            if (streamLimitCheckInterval) { clearInterval(streamLimitCheckInterval); streamLimitCheckInterval = null; }
            await runScheduledStreamTermination(String(streamId), 'duration');
        }
    };

    checkRemaining();
    streamLimitCheckInterval = setInterval(checkRemaining, 5000);
}

async function runScheduledStreamTermination(streamIdToEnd, reason = 'duration') {
    if (!streamIdToEnd) return;
    if (broadcastInterval) clearInterval(broadcastInterval);
    if (framePollInterval) clearInterval(framePollInterval);
    if (gridPollInterval) clearInterval(gridPollInterval);
    isFetchingFrame = false;

    endedStreamIds.add(streamIdToEnd);
    document.getElementById('stream-15min-warning-banner')?.remove();
    stopLiveInactivityWatch();
    sendWebRtcSignal({ type: 'stream-ended', streamId: streamIdToEnd, reason });

    const liveList = document.getElementById('live-streams-list');
    const cardEl = liveList?.querySelector(`[data-stream-id="${streamIdToEnd}"]`);
    if (cardEl) {
        markCardAsEnded(cardEl, { id: streamIdToEnd }, { followedSet: new Set(), avatarMap: {}, isMobileDevice: (window.innerWidth <= 768) || (navigator.maxTouchPoints > 0) });
    }

    if (canPollNetwork()) {
        try {
            const nowIso = new Date().toISOString();
            const { error: updErr } = await _supabase.from('live_streams').update({ status: 'ended', stream_url: 'ended', expires_at: nowIso }).eq('id', streamIdToEnd);
            if (updErr) await _supabase.from('live_streams').update({ expires_at: nowIso }).eq('id', streamIdToEnd);
        } catch (err) {}
    }

    if (reason === 'inactivity') alert('Dein Live-Stream wurde nach 30 Minuten Inaktivität automatisch beendet.');
    else alert('Die maximale Stream-Dauer von 12 Stunden ist erreicht. Dein Stream wurde automatisch beendet.');
    await closeLiveFullscreen();
}

function getAudioContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!audioCtx) audioCtx = new AudioCtx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
}

function findGiftByText(giftText) {
    if (!giftText) return campusGifts[0];
    const normalized = giftText.toLowerCase();
    return (
        campusGifts.find(g => normalized.includes(g.name.toLowerCase())) ||
        campusGifts.find(g => { const emoji = g.name.split(' ').pop(); return emoji && normalized.includes(emoji); }) ||
        campusGifts[0]
    );
}

export function playGiftSound(giftOrId) {
    const ctx = getAudioContext();
    if (!ctx) return;
    const giftId = typeof giftOrId === 'object' && giftOrId !== null ? giftOrId.id : Number(giftOrId) || 1;
    const profile = giftSoundProfiles[giftId] || giftSoundProfiles[1];
    const now = ctx.currentTime;

    profile.notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        osc.type = profile.type;
        osc.frequency.setValueAtTime(freq, now + idx * profile.step);
        const startAt = now + idx * profile.step;
        const endAt = startAt + profile.dur;
        gainNode.gain.setValueAtTime(0.0001, startAt);
        gainNode.gain.exponentialRampToValueAtTime(profile.gain, startAt + 0.02);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, endAt);
        osc.connect(gainNode);
        gainNode.connect(ctx.destination);
        osc.start(startAt);
        osc.stop(endAt + 0.02);
    });
}

function ensureGiftAndDesktopStyles() {
    if (!document.getElementById('live-gift-anim-styles')) {
        const style = document.createElement('style');
        style.id = 'live-gift-anim-styles';
        style.textContent = `
            @keyframes liveGiftBannerPop {
                0% { transform: translate(-50%, 28px) scale(0.75); opacity: 0; }
                8% { transform: translate(-50%, 0) scale(1.06); opacity: 1; }
                14% { transform: translate(-50%, 0) scale(1); opacity: 1; }
                88% { transform: translate(-50%, -10px) scale(1); opacity: 1; }
                100% { transform: translate(-50%, -32px) scale(0.92); opacity: 0; }
            }
            @keyframes liveGiftEmojiBurst {
                0% { transform: translateY(0) scale(0.5) rotate(-10deg); opacity: 0; }
                12% { opacity: 1; transform: translateY(-25px) scale(1.25) rotate(8deg); }
                100% { transform: translateY(-240px) scale(1.55) rotate(-14deg); opacity: 0; }
            }
        `;
        document.head.appendChild(style);
    }

    if (!document.getElementById('live-top-overlay-responsive-styles')) {
        const overlayStyle = document.createElement('style');
        overlayStyle.id = 'live-top-overlay-responsive-styles';
        overlayStyle.textContent = `
            #live-top-overlay-bar.live-top-overlay-bar { position: absolute; top: 16px; left: 16px; right: 16px; min-height: 34px; display: flex; align-items: center; justify-content: space-between; gap: 8px; z-index: 99999; pointer-events: none; }
            #live-top-overlay-bar .live-top-bar-left { display: inline-flex; align-items: center; gap: 6px; pointer-events: auto; min-width: 0; flex-wrap: wrap; }
            #live-top-overlay-bar .live-top-bar-right { display: inline-flex; align-items: center; gap: 6px; pointer-events: auto; flex-shrink: 0; }
            #live-top-overlay-bar #live-likes-counter-badge { pointer-events: auto; position: absolute; left: 50%; transform: translateX(-50%); height: 32px; background: rgba(15, 23, 42, 0.85); border: 2px solid #ec4899; color: #fff; padding: 0 14px; border-radius: 20px; font-size: 12px; font-weight: 900; display: inline-flex; align-items: center; justify-content: center; gap: 5px; cursor: pointer; box-shadow: 0 4px 15px rgba(0,0,0,0.5); white-space: nowrap; }
            @media (max-width: 767px) {
                #live-top-overlay-bar.live-top-overlay-bar { top: 10px; left: 10px; right: 10px; flex-wrap: wrap; align-items: flex-start; gap: 6px; }
                #live-top-overlay-bar .live-top-bar-left { flex: 1 1 auto; gap: 5px; }
                #live-top-overlay-bar #live-likes-counter-badge { position: static; transform: none; height: 30px; padding: 0 10px; font-size: 11px; }
                #live-top-overlay-bar .live-abo-btn { height: 30px !important; padding: 0 10px !important; font-size: 10px !important; }
                #live-top-overlay-bar #webrtc-connection-badge { height: 24px !important; padding: 0 8px !important; font-size: 9px !important; }
                #live-top-overlay-bar #guaranteed-live-viewer-badge { height: 30px !important; padding: 0 10px !important; font-size: 11px !important; }
                .live-player-warning-banner { top: 88px !important; font-size: 11px !important; padding: 8px 12px !important; }
            }
            @media (max-width: 420px) {
                #live-top-overlay-bar .live-viewers-label { display: none; }
                #live-top-overlay-bar .live-abo-period { display: none; }
            }
        `;
        document.head.appendChild(overlayStyle);
    }

    if (!document.getElementById('live-rubber-stamp-styles')) {
        const stampStyle = document.createElement('style');
        stampStyle.id = 'live-rubber-stamp-styles';
        stampStyle.textContent = `
            .rubber-stamp-ended { position: relative; display: inline-block; padding: 8px 22px; color: #ef233c; font-family: 'Impact', 'Arial Black', 'Stencil', sans-serif; font-size: 28px; font-weight: 900; letter-spacing: 3px; text-transform: none; transform: rotate(-11deg); border: 3px solid #ef233c; border-radius: 5px; background: rgba(15, 23, 42, 0.72); box-shadow: inset 0 0 0 2px rgba(239, 35, 60, 0.45), 0 6px 18px rgba(0, 0, 0, 0.55); filter: url(#rubber-stamp-distress); user-select: none; pointer-events: none; }
            .rubber-stamp-ended::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(90deg, transparent 0px, transparent 11px, rgba(15, 23, 42, 0.55) 11px, rgba(15, 23, 42, 0.55) 13px); pointer-events: none; }
        `;
        document.head.appendChild(stampStyle);
    }

    if (!document.getElementById('rubber-stamp-svg-filter')) {
        const svgFilter = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svgFilter.id = 'rubber-stamp-svg-filter';
        svgFilter.setAttribute('width', '0');
        svgFilter.setAttribute('height', '0');
        svgFilter.style.position = 'absolute';
        svgFilter.innerHTML = `<defs><filter id="rubber-stamp-distress" x="-15%" y="-15%" width="130%" height="130%"><feTurbulence type="fractalNoise" baseFrequency="0.14" numOctaves="3" seed="7" result="noise" /><feDisplacementMap in="SourceGraphic" in2="noise" scale="3.2" xChannelSelector="R" yChannelSelector="G" /></filter></defs>`;
        document.body.appendChild(svgFilter);
    }

    if (!document.getElementById('live-desktop-left-chat-styles')) {
        const desktopStyle = document.createElement('style');
        desktopStyle.id = 'live-desktop-left-chat-styles';
        desktopStyle.textContent = `
            #desktop-chat-reopen-btn { display: none; }
            @media (min-width: 768px) {
                #live-fullscreen-modal.desktop-left-chat-active.chat-is-collapsed #desktop-chat-reopen-btn { display: inline-flex !important; position: fixed !important; top: 146px !important; left: 16px !important; z-index: 100080 !important; align-items: center; gap: 6px; background: rgba(15, 23, 42, 0.92); color: #fff; border: 1px solid rgba(255, 255, 255, 0.3); border-radius: 12px; padding: 8px 14px; font-size: 12px; font-weight: 900; cursor: pointer; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65); backdrop-filter: none; }
            }
        `;
        document.head.appendChild(desktopStyle);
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
        const hasChatControls = Boolean(chatMessagesEl || chatInputContainer);
        if (!containsPlayer && hasChatControls && candidate.parentElement === modal) return candidate;
        if (!containsPlayer && candidate.parentElement && candidate.parentElement !== document.body) {
            if (playerContainer && candidate.parentElement.contains(playerContainer)) return candidate;
        }
        candidate = candidate.parentElement;
    }
    return chatMessagesEl?.parentElement || chatInputContainer?.parentElement || null;
}

function syncDesktopChatBarState() {
    const pctValue = Math.round(desktopChatOpacity * 100);
    const label = document.getElementById('live-chat-opacity-label');
    if (label) label.textContent = `${pctValue}%`;
    const slider = document.getElementById('live-chat-opacity-slider');
    if (slider && document.activeElement !== slider) slider.value = String(pctValue);
}

function applyDesktopChatLayout() {
    ensureGiftAndDesktopStyles();
    const modal = document.getElementById('live-fullscreen-modal');
    if (!modal) return;

    const chatPanel = findDesktopChatContainer(modal);
    const chatMessagesEl = modal.querySelector('#live-chat-messages') || document.getElementById('live-chat-messages');
    const chatInputContainer = modal.querySelector('#live-chat-input-container') || document.getElementById('live-chat-input-container');

    let reopenBtn = document.getElementById('desktop-chat-reopen-btn');
    if (!reopenBtn) {
        reopenBtn = document.createElement('button');
        reopenBtn.id = 'desktop-chat-reopen-btn';
        reopenBtn.type = 'button';
        reopenBtn.textContent = '💬 Chat ausklappen';
        reopenBtn.onclick = () => toggleDesktopLiveChatCollapse(false);
        modal.appendChild(reopenBtn);
    }

    const isDesktop = window.innerWidth >= 768;

    if (isDesktop && chatPanel) {
        modal.classList.add('desktop-left-chat-active');
        modal.classList.toggle('chat-is-collapsed', desktopChatCollapsed);

        const alpha = desktopChatOpacity;
        const panelBg = `rgba(15, 23, 42, ${alpha})`;
        const headerBg = `rgba(15, 23, 42, ${Math.min(1, alpha + 0.15)})`;

        if (desktopChatCollapsed) {
            chatPanel.style.setProperty('display', 'none', 'important');
        } else {
            chatPanel.style.setProperty('position', 'fixed', 'important');
            chatPanel.style.setProperty('top', '146px', 'important');
            chatPanel.style.setProperty('left', '16px', 'important');
            chatPanel.style.setProperty('bottom', '16px', 'important');
            chatPanel.style.setProperty('right', 'auto', 'important');
            chatPanel.style.setProperty('width', '330px', 'important');
            chatPanel.style.setProperty('max-width', 'calc(100vw - 32px)', 'important');
            chatPanel.style.setProperty('height', 'calc(100vh - 162px)', 'important');
            chatPanel.style.setProperty('max-height', 'calc(100vh - 162px)', 'important');
            chatPanel.style.setProperty('z-index', '100060', 'important');
            chatPanel.style.setProperty('display', 'flex', 'important');
            chatPanel.style.setProperty('flex-direction', 'column', 'important');
            chatPanel.style.setProperty('overflow', 'hidden', 'important');
            chatPanel.style.setProperty('background', panelBg, 'important');
            chatPanel.style.setProperty('background-color', panelBg, 'important');
            chatPanel.style.setProperty('border', '1px solid rgba(255, 255, 255, 0.2)', 'important');
            chatPanel.style.setProperty('border-radius', '16px', 'important');
            chatPanel.style.setProperty('box-shadow', '0 14px 36px rgba(0, 0, 0, 0.55)', 'important');
            chatPanel.style.setProperty('backdrop-filter', 'none', 'important');
        }

        let controlsBar = document.getElementById('desktop-chat-controls-bar');
        const pctValue = Math.round(desktopChatOpacity * 100);
        if (!controlsBar) {
            controlsBar = document.createElement('div');
            controlsBar.id = 'desktop-chat-controls-bar';
        }
        if (controlsBar.parentElement !== chatPanel) chatPanel.prepend(controlsBar);

        controlsBar.style.cssText = `display: flex !important; align-items: center; justify-content: space-between; gap: 8px; padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.16); flex-shrink: 0; position: relative; z-index: 100075; background: ${headerBg}; backdrop-filter: none;`;
        controlsBar.innerHTML = `<button type="button" onclick="toggleDesktopLiveChatCollapse(true)" style="background: rgba(236, 72, 153, 0.25); border: 1px solid rgba(236, 72, 153, 0.65); color: #fff; font-size: 11px; font-weight: 900; padding: 5px 10px; border-radius: 8px; cursor: pointer; white-space: nowrap;">➖ Einklappen</button><div style="display: flex; align-items: center; gap: 6px; flex: 1; justify-content: flex-end;"><span style="font-size: 10px; font-weight: 800; color: #f8fafc; white-space: nowrap;">Transparenz: <strong id="live-chat-opacity-label">${pctValue}%</strong></span><input type="range" id="live-chat-opacity-slider" min="15" max="100" step="5" value="${pctValue}" oninput="setDesktopLiveChatOpacity(this.value)" onchange="setDesktopLiveChatOpacity(this.value)" style="width: 82px; margin: 0; padding: 0; accent-color: #ec4899; cursor: pointer;"></div>`;
        syncDesktopChatBarState();

        if (chatMessagesEl) {
            chatMessagesEl.style.setProperty('flex', '1', 'important');
            chatMessagesEl.style.setProperty('height', 'auto', 'important');
            chatMessagesEl.style.setProperty('min-height', '120px', 'important');
            chatMessagesEl.style.setProperty('max-height', 'none', 'important');
            chatMessagesEl.style.setProperty('background', 'transparent', 'important');
            chatMessagesEl.style.setProperty('background-color', 'transparent', 'important');
            chatMessagesEl.style.setProperty('backdrop-filter', 'none', 'important');
        }
        if (chatInputContainer) {
            chatInputContainer.style.setProperty('background', headerBg, 'important');
            chatInputContainer.style.setProperty('background-color', headerBg, 'important');
            chatInputContainer.style.setProperty('backdrop-filter', 'none', 'important');
            chatInputContainer.style.setProperty('flex-shrink', '0', 'important');
        }
    } else {
        modal.classList.remove('desktop-left-chat-active', 'chat-is-collapsed');
        document.getElementById('desktop-chat-controls-bar')?.remove();
        if (chatPanel) {
            ['position', 'top', 'left', 'bottom', 'right', 'width', 'max-width', 'height', 'max-height', 'z-index', 'display', 'flex-direction', 'overflow', 'background', 'background-color', 'border', 'border-radius', 'box-shadow', 'backdrop-filter'].forEach(p => chatPanel.style.removeProperty(p));
        }
        if (chatMessagesEl) {
            ['flex', 'height', 'min-height', 'max-height', 'background', 'background-color', 'backdrop-filter'].forEach(p => chatMessagesEl.style.removeProperty(p));
        }
        if (chatInputContainer) {
            ['background', 'background-color', 'backdrop-filter', 'flex-shrink'].forEach(p => chatInputContainer.style.removeProperty(p));
        }
    }
}

window.toggleDesktopLiveChatCollapse = function(forceCollapse = null) {
    resetLiveInactivityTimer();
    desktopChatCollapsed = typeof forceCollapse === 'boolean' ? forceCollapse : !desktopChatCollapsed;
    applyDesktopChatLayout();
};

window.setDesktopLiveChatOpacity = function(percentValue) {
    resetLiveInactivityTimer();
    const parsed = Number(percentValue);
    const num = Number.isFinite(parsed) ? Math.max(15, Math.min(100, parsed)) : 60;
    desktopChatOpacity = num / 100;
    syncDesktopChatBarState();

    const modal = document.getElementById('live-fullscreen-modal');
    const chatPanel = findDesktopChatContainer(modal);
    const controlsBar = document.getElementById('desktop-chat-controls-bar');
    const chatInputContainer = modal?.querySelector('#live-chat-input-container') || document.getElementById('live-chat-input-container');
    const panelBg = `rgba(15, 23, 42, ${desktopChatOpacity})`;
    const headerBg = `rgba(15, 23, 42, ${Math.min(1, desktopChatOpacity + 0.15)})`;

    if (chatPanel && window.innerWidth >= 768) {
        chatPanel.style.setProperty('background', panelBg, 'important');
        chatPanel.style.setProperty('background-color', panelBg, 'important');
        chatPanel.style.setProperty('backdrop-filter', 'none', 'important');
    }
    if (controlsBar) {
        controlsBar.style.background = headerBg;
        controlsBar.style.backdropFilter = 'none';
    }
    if (chatInputContainer && window.innerWidth >= 768) {
        chatInputContainer.style.setProperty('background', headerBg, 'important');
        chatInputContainer.style.setProperty('background-color', headerBg, 'important');
        chatInputContainer.style.setProperty('backdrop-filter', 'none', 'important');
    }
};

window.addEventListener('resize', () => {
    if (activeStreamId) applyDesktopChatLayout();
});

export function playLiveGiftAnimation(giftText, senderLabel = 'Jemand', giftObj = null) {
    const playerContainer = document.getElementById('live-stream-player-container');
    if (!playerContainer) return;
    ensureGiftAndDesktopStyles();

    const matchedGift = giftObj || findGiftByText(giftText);
    playGiftSound(matchedGift);

    const cleanSender = senderLabel.includes('@') ? senderLabel.split('@')[0] : senderLabel;
    const emojiMatch = giftText.match(/(\p{Extended_Pictographic})/gu);
    const giftEmoji = emojiMatch && emojiMatch.length > 0 ? emojiMatch[emojiMatch.length - 1] : '🎁';
    const shortLabel = giftText.replace(/^🎁\s*HAT\s+/i, '').replace(/\s*GESENDET!.*$/i, '').trim();
    const animationDurationMs = 5200;

    const banner = document.createElement('div');
    banner.style.cssText = `position: absolute; bottom: 28px; left: 50%; transform: translate(-50%, 0); z-index: 99998; pointer-events: none; background: linear-gradient(135deg, rgba(245, 158, 11, 0.95), rgba(236, 72, 153, 0.95)); color: #fff; padding: 11px 20px; border-radius: 999px; font-size: 12px; font-weight: 900; letter-spacing: 0.3px; box-shadow: 0 10px 30px rgba(236, 72, 153, 0.55); border: 2px solid rgba(255, 255, 255, 0.45); white-space: nowrap; animation: liveGiftBannerPop ${animationDurationMs}ms cubic-bezier(0.22, 1, 0.36, 1) forwards;`;
    banner.innerHTML = `${giftEmoji} <strong>${escapeHtml(cleanSender)}</strong> sendet <strong>${escapeHtml(shortLabel || giftText)}</strong> ✨`;
    playerContainer.appendChild(banner);
    setTimeout(() => banner.remove(), animationDurationMs + 150);

    for (let i = 0; i < 12; i++) {
        const burst = document.createElement('div');
        const offsetX = 15 + Math.random() * 70;
        const delayMs = i * 320;
        burst.textContent = i % 2 === 0 ? giftEmoji : '✨';
        burst.style.cssText = `position: absolute; left: ${offsetX}%; bottom: 52px; font-size: ${24 + Math.floor(Math.random() * 14)}px; z-index: 99997; pointer-events: none; animation: liveGiftEmojiBurst 2.4s ease-out ${delayMs}ms forwards;`;
        playerContainer.appendChild(burst);
        setTimeout(() => burst.remove(), 2550 + delayMs);
    }
}

function triggerGiftAnimationIfNeeded(msg) {
    if (!msg || !msg.message_text) return;
    const isGift = msg.message_text.includes('🎁') && msg.message_text.includes('GESENDET');
    const isCheer = msg.message_text.includes('💸') && msg.message_text.includes('CHEER');
    if (!isGift && !isCheer) return;
    const msgKey = String(msg.id || `${msg.sender_email}_${msg.message_text}_${msg.created_at}`);
    if (animatedGiftMsgIds.has(msgKey)) return;
    animatedGiftMsgIds.add(msgKey);
    playLiveGiftAnimation(msg.message_text, msg.sender_email || 'Jemand');
}

export async function handlePreLiveCheck() {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich zuerst ein, um einen Live-Stream zu starten!');
        return;
    }
    if (!canPollNetwork()) {
        renderOfflineBanner(true);
        alert('Du bist aktuell offline. Bitte verbinde dich mit dem Internet, um einen Live-Stream zu starten.');
        return;
    }
    isHostMicMuted = false;
    isHostCamHidden = false;
    currentCameraFacingMode = 'user';

    try {
        localStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
    } catch (err) {
        console.warn('Kamera-Zugriff verweigert oder nicht verfügbar:', err);
        alert('Kamera- und Mikrofon-Zugriff wird für den Live-Stream benötigt.');
        return;
    }
    showPreLivePreviewModal();
}

function showPreLivePreviewModal() {
    let previewModal = document.getElementById('live-preview-modal');
    selectedMainCategory = '💬 Plaudern';
    selectedSubCategory = 'Allgemein';

    if (!previewModal) {
        previewModal = document.createElement('div');
        previewModal.id = 'live-preview-modal';
        previewModal.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(9, 13, 22, 0.96); z-index: 10000; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 12px; box-sizing: border-box; overflow-y: auto;';
        previewModal.innerHTML = `
            <div style="width: 100%; max-width: 440px; background: #0f172a; border: 1px solid var(--border); border-radius: 16px; overflow: hidden; display: flex; flex-direction: column; box-shadow: 0 20px 40px rgba(0,0,0,0.8); max-height: 95vh;">
                <div style="padding: 14px 16px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; flex-shrink: 0;">
                    <h3 style="font-size: 15px; font-weight: 900; color: #fff; margin: 0;">🎥 Live-Stream Setup</h3>
                    <button type="button" onclick="closePreLivePreview()" style="background: none; border: none; color: #fff; font-size: 22px; cursor: pointer;">&times;</button>
                </div>
                <div style="position: relative; width: 100%; height: 180px; background: #000; flex-shrink: 0;">
                    <video id="preview-camera-video" autoplay muted playsinline style="width: 100%; height: 100%; object-fit: cover;"></video>
                    <div style="position: absolute; top: 10px; left: 10px; background: rgba(16,185,129,0.2); border: 1px solid #10b981; color: #10b981; padding: 3px 8px; border-radius: 20px; font-size: 10px; font-weight: 800;">Kamera bereit (WebRTC HD) 🎥</div>
                </div>
                <div style="padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; overflow-y: auto; flex: 1;">
                    <label style="font-size: 11px; font-weight: 600; color: var(--text-muted);">1. Hauptkategorie wählen:</label>
                    <div id="preview-main-cat-pills" style="display: flex; gap: 6px; flex-wrap: wrap;">
                        <button type="button" class="cat-pill active" onclick="selectMainPreviewCategory(this, '💬 Plaudern')" style="background: var(--gradient-main); border: none; padding: 5px 10px; border-radius: 20px; color: #fff; font-size: 11px; font-weight: 800; cursor: pointer;">💬 Plaudern</button>
                        <button type="button" class="cat-pill" onclick="selectMainPreviewCategory(this, '🎮 Gaming')" style="background: rgba(255,255,255,0.06); border: 1px solid var(--border); padding: 5px 10px; border-radius: 20px; color: #fff; font-size: 11px; font-weight: 800; cursor: pointer;">🎮 Gaming</button>
                        <button type="button" class="cat-pill" onclick="selectMainPreviewCategory(this, '🎵 Musik')" style="background: rgba(255,255,255,0.06); border: 1px solid var(--border); padding: 5px 10px; border-radius: 20px; color: #fff; font-size: 11px; font-weight: 800; cursor: pointer;">🎵 Musik</button>
                        <button type="button" class="cat-pill" onclick="selectMainPreviewCategory(this, '📚 Lernen')" style="background: rgba(255,255,255,0.06); border: 1px solid var(--border); padding: 5px 10px; border-radius: 20px; color: #fff; font-size: 11px; font-weight: 800; cursor: pointer;">📚 Lernen</button>
                    </div>
                    <label style="font-size: 11px; font-weight: 600; color: var(--text-muted); margin-top: 2px;">2. Genre / Unterkategorie:</label>
                    <div id="preview-sub-cat-pills" style="display: flex; gap: 5px; flex-wrap: wrap; max-height: 80px; overflow-y: auto;"></div>
                    <label style="font-size: 11px; font-weight: 600; color: var(--text-muted); margin-top: 2px;">Stream-Info / Titel:</label>
                    <input type="text" id="preview-stream-title-input" placeholder="z. B. Live Coding oder Campus Talk..." style="background: rgba(255,255,255,0.06); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; color: #fff; font-size: 11px;">
                    <label style="font-size: 11px; font-weight: 600; color: var(--text-muted);">Standort / Hörsaal:</label>
                    <input type="text" id="preview-location-input" value="Uni Wien Hauptgebäude" style="background: rgba(255,255,255,0.06); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; color: #fff; font-size: 11px;">
                    <button type="button" class="btn" onclick="confirmAndStartLiveStream()" style="margin-top: 4px; background: var(--gradient-main); font-weight: 900; padding: 10px; font-size: 12px;">Jetzt live gehen 🚀</button>
                </div>
            </div>
        `;
        document.body.appendChild(previewModal);
    } else {
        previewModal.classList.remove('hidden');
    }

    const vidEl = document.getElementById('preview-camera-video');
    if (vidEl && localStream) {
        vidEl.srcObject = localStream;
        vidEl.muted = true;
        vidEl.play().catch(() => {});
    }
    updateSubCategoriesUI('💬 Plaudern');
}

export function selectMainPreviewCategory(btnElement, mainCat) {
    selectedMainCategory = mainCat;
    document.querySelectorAll('#preview-main-cat-pills button').forEach(btn => {
        btn.classList.remove('active');
        btn.style.background = 'rgba(255,255,255,0.06)';
        btn.style.border = '1px solid var(--border)';
    });
    btnElement.classList.add('active');
    btnElement.style.background = 'var(--gradient-main)';
    btnElement.style.border = 'none';
    updateSubCategoriesUI(mainCat);
}

function updateSubCategoriesUI(mainCat) {
    const subContainer = document.getElementById('preview-sub-cat-pills');
    if (!subContainer) return;

    const subs = subCategoriesMap[mainCat] || ['Allgemein'];
    selectedSubCategory = subs[0];
    subContainer.innerHTML = '';

    subs.forEach((sub, index) => {
        const subBtn = document.createElement('button');
        subBtn.type = 'button';
        subBtn.className = index === 0 ? 'cat-pill active' : 'cat-pill';
        subBtn.textContent = sub;
        subBtn.style.cssText = index === 0
            ? 'background: rgba(99,102,241,0.3); border: 1px solid #818cf8; padding: 4px 10px; border-radius: 16px; color: #fff; font-size: 10px; font-weight: 700; cursor: pointer;'
            : 'background: rgba(255,255,255,0.04); border: 1px solid var(--border); padding: 4px 10px; border-radius: 16px; color: var(--text-muted); font-size: 10px; font-weight: 700; cursor: pointer;';
        subBtn.onclick = () => {
            selectedSubCategory = sub;
            document.querySelectorAll('#preview-sub-cat-pills button').forEach(b => {
                b.style.background = 'rgba(255,255,255,0.04)';
                b.style.border = '1px solid var(--border)';
                b.style.color = 'var(--text-muted)';
            });
            subBtn.style.background = 'rgba(99,102,241,0.3)';
            subBtn.style.border = '1px solid #818cf8';
            subBtn.style.color = '#fff';
        };
        subContainer.appendChild(subBtn);
    });
}

export function closePreLivePreview() {
    document.getElementById('live-preview-modal')?.classList.add('hidden');
    if (localStream && !activeStreamId) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
    }
}

export async function confirmAndStartLiveStream() {
    const location = document.getElementById('preview-location-input')?.value.trim() || 'Uni Wien';
    const customTitle = document.getElementById('preview-stream-title-input')?.value.trim() || '';
    const finalCategoryLabel = `${selectedMainCategory} • ${selectedSubCategory}`;
    const finalTitle = customTitle || `${selectedSubCategory} live aus ${location}`;

    if (!validateInputOrAlert(finalCategoryLabel) || !validateInputOrAlert(location)) return;
    if (!canPollNetwork()) {
        renderOfflineBanner(true);
        alert('Keine Internetverbindung. Live-Stream kann aktuell nicht gestartet werden.');
        return;
    }

    document.getElementById('live-preview-modal')?.classList.add('hidden');
    await startLiveStreamBroadcast(finalCategoryLabel, location, finalTitle, 'active');
}

async function startLiveStreamBroadcast(category, location, title, streamUrl = 'active') {
    try {
        const expiresAt = new Date(Date.now() + MAX_STREAM_DURATION_MS).toISOString();
        const { data, error } = await _supabase
            .from('live_streams')
            .insert([{
                id: crypto.randomUUID(),
                host_email: state.currentUserEmail,
                title, category, location,
                stream_url: streamUrl,
                viewers_count: 1,
                likes_count: 0,
                expires_at: expiresAt,
                created_at: new Date().toISOString()
            }])
            .select()
            .single();

        if (error) {
            if (isNetworkError(error)) renderOfflineBanner(true);
            alert('Datenbank-Fehler beim Starten: ' + error.message);
            return;
        }

        activeStreamId = data.id;
        activeStreamHostEmail = data.host_email || state.currentUserEmail || '';
        warningShownForStreamId = null;
        endedStreamIds.delete(String(data.id));
        loadLiveStreams();
        startCanvasBroadcasting();
        startHostStreamDurationWatch(data.id, data.expires_at || expiresAt);

        if (localStream) {
            openLiveFullscreen(data.id, category, location, title, true, data.host_email);
        }
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
        alert('Fehler beim Starten des Streams: ' + err.message);
        if (localStream) {
            localStream.getTracks().forEach(track => track.stop());
            localStream = null;
        }
    }
}

function startCanvasBroadcasting() {
    if (broadcastInterval) clearInterval(broadcastInterval);
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const ctx = canvas.getContext('2d');
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    video.srcObject = localStream;
    video.play().catch(() => {});

    broadcastInterval = setInterval(async () => {
        if (!activeStreamId || !localStream || endedStreamIds.has(String(activeStreamId)) || !canPollNetwork()) return;
        try {
            if (video.srcObject !== localStream) {
                video.srcObject = localStream;
                video.play().catch(() => {});
            }
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.55);
            await _supabase.from('live_streams').update({ current_frame: dataUrl }).eq('id', activeStreamId);
        } catch (e) {}
    }, HOST_FRAME_BROADCAST_MS);
}

function buildStreamCardHtml(stream, options) {
    const { isEnded, isFollowed, isMyStream, isMobileDevice, streamerAvatarUrl } = options;
    const category = stream.category || 'Live Stream';
    const location = stream.location || 'Wien / Campus';
    const streamTitle = stream.title || 'Campus Stream';
    const streamId = stream.id ? String(stream.id) : '0000';
    const hostEmail = stream.host_email || '';
    const normalizedHost = hostEmail.trim().toLowerCase();
    const hostShortName = hostEmail ? hostEmail.split('@')[0] : 'streamer';
    const viewers = stream.viewers_count || 1;
    const followLabels = getLiveFollowButtonLabels();

    let backgroundMediaHtml = '';
    if (isEnded) {
        backgroundMediaHtml = `<div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: #090d16; display: flex; flex-direction: column; align-items: center; justify-content: center; z-index: 1; filter: grayscale(35%);"><div style="width: 80px; height: 80px; border-radius: 50%; border: 2px solid var(--text-muted); overflow: hidden; opacity: 0.55; margin-bottom: 10px;"><img src="${streamerAvatarUrl}" alt="Streamer" style="width: 100%; height: 100%; object-fit: cover;"></div><div style="position: absolute; top: 41%; left: 50%; transform: translate(-50%, -50%); z-index: 20; pointer-events: none;"><span class="rubber-stamp-ended">Beendet</span></div></div>`;
    } else if (isMobileDevice) {
        backgroundMediaHtml = `<div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: radial-gradient(circle at center, #1e293b 0%, #090d16 100%); display: flex; flex-direction: column; align-items: center; justify-content: center; z-index: 1;"><div style="width: 88px; height: 88px; border-radius: 50%; border: 3px solid var(--primary); overflow: hidden; box-shadow: 0 8px 24px rgba(0,0,0,0.6); background: #0f172a; margin-bottom: 10px;"><img src="${streamerAvatarUrl}" alt="Streamer" style="width: 100%; height: 100%; object-fit: cover;"></div><span style="font-size: 11px; font-weight: 800; color: var(--text-muted); background: rgba(255,255,255,0.05); padding: 4px 10px; border-radius: 20px; border: 1px solid var(--border);">Live-Profil 🔴</span></div>`;
    } else {
        const previewImageSrc = stream.current_frame || streamerAvatarUrl;
        backgroundMediaHtml = `<div style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; z-index: 1; overflow: hidden; background: #000;"><img id="grid-thumb-img-${escapeAttr(streamId)}" src="${previewImageSrc}" style="width: 100%; height: 100%; object-fit: cover;" muted playsinline alt="Live Vorschau"></div>`;
    }

    const followButtonHtml = (!isMyStream && hostEmail)
        ? `<button type="button" class="inline-follow-btn inline-follow-btn--live-card ${isFollowed ? 'is-following' : ''}" data-follow-email="${escapeAttr(normalizedHost)}" data-follow-name="${escapeAttr(hostShortName)}" aria-pressed="${isFollowed}" aria-label="${isFollowed ? `${escapeAttr(hostShortName)} nicht mehr folgen` : `${escapeAttr(hostShortName)} folgen`}" onclick="event.stopPropagation(); window.toggleStreamHostFollow('${escapeAttr(hostEmail)}', this)">${isFollowed ? followLabels.following : followLabels.follow}</button>`
        : '';

    const badgeHtml = isEnded
        ? `<div style="position: absolute; top: 12px; left: 12px; right: 12px; display: flex; justify-content: space-between; align-items: center; gap: 6px; z-index: 12;"><div style="background: rgba(100, 116, 139, 0.25); border: 1px solid rgba(100, 116, 139, 0.6); color: #94a3b8; padding: 3px 8px; border-radius: 20px; font-size: 10px; font-weight: 900;">VERGANGEN</div>${followButtonHtml}</div>`
        : `<div style="position: absolute; top: 12px; left: 12px; right: 12px; display: flex; justify-content: space-between; align-items: center; gap: 6px; z-index: 12;"><div style="display: flex; gap: 6px; align-items: center;"><div style="background: rgba(239, 68, 68, 0.25); border: 1px solid rgba(239, 68, 68, 0.6); color: #ef4444; padding: 3px 8px; border-radius: 20px; font-size: 10px; font-weight: 900; display: flex; align-items: center; gap: 4px; backdrop-filter: blur(4px);"><span style="width: 6px; height: 6px; background: #ef4444; border-radius: 50%; display: inline-block;"></span> LIVE</div></div>${followButtonHtml}</div>`;

    const hostLinkHtml = hostEmail
        ? `<button type="button" onclick="event.stopPropagation(); if(window.openPublicProfile) window.openPublicProfile('${escapeAttr(hostEmail)}');" style="background: transparent; border: none; padding: 0; color: #cbd5e1; font-size: 10px; font-weight: 800; cursor: pointer; margin-bottom: 4px; text-align: left;">@${escapeHtml(hostShortName)}</button>`
        : '';

    return `${backgroundMediaHtml}${badgeHtml}<div style="position: absolute; bottom: 0; left: 0; width: 100%; background: linear-gradient(0deg, rgba(9,13,22,0.98) 20%, rgba(9,13,22,0.7) 75%, transparent 100%); padding: 20px 14px 14px 14px; display: flex; flex-direction: column; align-items: flex-start; z-index: 10; box-sizing: border-box;"><div style="font-size: 11px; font-weight: 800; color: #818cf8; margin-bottom: 2px;">${isEnded ? '⏹️' : '🔴'} ${escapeHtml(category)}</div><div style="font-size: 13px; color: #fff; font-weight: 900; margin-bottom: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; width: 100%;">${escapeHtml(streamTitle)}</div>${hostLinkHtml}<div style="font-size: 10px; color: var(--text-muted); margin-bottom: 8px;">${isEnded ? 'Stream beendet' : `👥 ${viewers} Zuschauer aktiv`}</div><button type="button" class="btn" style="width: 100%; padding: 7px; font-size: 11px; font-weight: 900; background: var(--gradient-main); cursor: pointer; border-radius: 8px;" onclick="event.stopPropagation(); openLiveFullscreen('${escapeAttr(streamId)}', '${escapeAttr(category)}', '${escapeAttr(location)}', '${escapeAttr(streamTitle)}', ${Boolean(isMyStream)}, '${escapeAttr(hostEmail)}')">${isEnded ? 'Details ansehen 🔍' : 'Vollbild beitreten 🚀'}</button></div>`;
}

function markCardAsEnded(cardEl, streamObj, meta) {
    if (!cardEl) return;
    const sId = streamObj?.id ? String(streamObj.id) : cardEl.getAttribute('data-stream-id') || '';
    if (sId) endedStreamIds.add(sId);
    cardEl.setAttribute('data-rendered-ended', '1');
    const hEmail = streamObj?.host_email || '';
    const isFollowed = meta.followedSet.has(hEmail.toLowerCase());
    const isMyStream = state.currentUserEmail && hEmail.toLowerCase() === state.currentUserEmail.toLowerCase();
    const sAvatar = meta.avatarMap[hEmail.toLowerCase()] || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(hEmail || 'campus')}`;
    cardEl.innerHTML = buildStreamCardHtml({ ...(streamObj || {}), id: sId, status: 'ended', is_ended: true, stream_url: 'ended' }, { isEnded: true, isFollowed, isMyStream, isMobileDevice: meta.isMobileDevice, streamerAvatarUrl: sAvatar });
}

export async function loadLiveStreams() {
    ensureGiftAndDesktopStyles();
    ensureLiveRankingButtonInLiveTab();
    const liveList = document.getElementById('live-streams-list');
    if (!liveList) return;

    if (!canPollNetwork()) {
        renderOfflineBanner(true);
        liveList.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align:center; padding: 20px;">Offline – Live-Streams können aktuell nicht geladen werden.</p>';
        return;
    }

    liveList.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align:center; padding: 20px;">Lade Streams...</p>';
    const oneHourAgoIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();

    let query = _supabase.from('live_streams').select('*').gt('expires_at', oneHourAgoIso).order('created_at', { ascending: false });
    if (currentActiveFilter && currentActiveFilter !== 'Alle') query = query.ilike('category', `%${currentActiveFilter}%`);

    const { data: streams, error } = await query;
    if (error || !streams || streams.length === 0) {
        if (error && isNetworkError(error)) renderOfflineBanner(true);
        liveList.innerHTML = `<div style="text-align: center; padding: 40px 20px;"><p style="color: var(--text-muted); font-size: 13px; margin-bottom: 12px;">Keine Streams für "${escapeHtml(currentActiveFilter)}".</p><p style="color: var(--text-muted); font-size: 11px;">Starte deinen eigenen Stream mit dem "+ Start"-Button!</p></div>`;
        return;
    }

    const followedSet = await loadCombinedFollowingSet();

    const nowMs = Date.now();
    const sortedStreams = [...streams].sort((a, b) => {
        const aEnded = isStreamEnded(a, nowMs);
        const bEnded = isStreamEnded(b, nowMs);
        if (aEnded !== bEnded) return aEnded ? 1 : -1;
        const aFollowed = followedSet.has((a.host_email || '').toLowerCase()) ? 1 : 0;
        const bFollowed = followedSet.has((b.host_email || '').toLowerCase()) ? 1 : 0;
        if (bFollowed !== aFollowed) return bFollowed - aFollowed;
        const aEngagement = (Number(a.viewers_count) || 0) * 2 + (Number(a.likes_count) || 0);
        const bEngagement = (Number(b.viewers_count) || 0) * 2 + (Number(b.likes_count) || 0);
        if (bEngagement !== aEngagement) return bEngagement - aEngagement;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    const hostEmails = [...new Set(sortedStreams.map(s => s.host_email).filter(Boolean))];
    const avatarMap = {};
    if (hostEmails.length > 0) {
        try {
            const { data: usersData } = await _supabase.from('users').select('email, avatar_url').in('email', hostEmails);
            if (usersData) usersData.forEach(u => { if (u.email && u.avatar_url) avatarMap[u.email.toLowerCase()] = u.avatar_url; });
        } catch (e) {}
    }

    liveList.innerHTML = '';
    liveList.style.cssText = 'display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; padding: 16px; box-sizing: border-box;';

    const isMobileDevice = (window.innerWidth <= 768) || (navigator.maxTouchPoints > 0);
    const streamCacheById = new Map();
    const gridMeta = { followedSet, avatarMap, isMobileDevice };

    for (const stream of sortedStreams) {
        const streamId = stream.id ? String(stream.id) : '0000';
        streamCacheById.set(streamId, stream);
        const item = document.createElement('div');
        item.className = 'reel-item';
        item.setAttribute('data-stream-id', streamId);
        item.style.cssText = 'position: relative; width: 100%; height: 380px; overflow: hidden; background: #0b0f19; border: 1px solid var(--border); border-radius: 16px; cursor: pointer; box-shadow: 0 10px 25px rgba(0,0,0,0.5); transition: transform 0.2s ease, border-color 0.2s ease;';
        item.onmouseover = () => { item.style.transform = 'translateY(-3px)'; item.style.borderColor = 'var(--primary)'; };
        item.onmouseout = () => { item.style.transform = 'translateY(0)'; item.style.borderColor = 'var(--border)'; };

        const category = stream.category || 'Live Stream';
        const location = stream.location || 'Wien / Campus';
        const streamTitle = stream.title || 'Campus Stream';
        const hostEmail = stream.host_email || '';
        const isEnded = isStreamEnded(stream, Date.now());
        if (isEnded) item.setAttribute('data-rendered-ended', '1');
        const isFollowed = followedSet.has(hostEmail.toLowerCase());
        const isMyStream = state.currentUserEmail && hostEmail.toLowerCase() === state.currentUserEmail.toLowerCase();
        const streamerAvatarUrl = avatarMap[hostEmail.toLowerCase()] || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(hostEmail || 'campus')}`;

        item.innerHTML = buildStreamCardHtml(stream, { isEnded, isFollowed, isMyStream, isMobileDevice, streamerAvatarUrl });
        item.onclick = () => openLiveFullscreen(streamId, category, location, streamTitle, isMyStream, hostEmail);
        liveList.appendChild(item);
    }

    if (streamGridChannel) { _supabase.removeChannel(streamGridChannel); streamGridChannel = null; }

    streamGridChannel = _supabase
        .channel('public:live_streams:grid_updates')
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'live_streams' }, payload => {
            const updated = payload.new;
            if (!updated || !updated.id) return;
            const sId = String(updated.id);
            streamCacheById.set(sId, { ...(streamCacheById.get(sId) || {}), ...updated });
            const cardEl = liveList.querySelector(`[data-stream-id="${sId}"]`);
            if (!cardEl) return;
            if (isStreamEnded(updated, Date.now())) markCardAsEnded(cardEl, updated, gridMeta);
            else if (!isMobileDevice && updated.current_frame && cardEl.getAttribute('data-rendered-ended') !== '1') {
                const imgEl = document.getElementById(`grid-thumb-img-${sId}`);
                if (imgEl) imgEl.src = updated.current_frame;
            }
        })
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'live_streams' }, payload => {
            const deletedId = payload.old?.id ? String(payload.old.id) : null;
            if (!deletedId) return;
            endedStreamIds.add(deletedId);
            const cardEl = liveList.querySelector(`[data-stream-id="${deletedId}"]`);
            if (cardEl) markCardAsEnded(cardEl, streamCacheById.get(deletedId) || { id: deletedId }, gridMeta);
        })
        .subscribe();

    if (gridPollInterval) clearInterval(gridPollInterval);
    gridPollInterval = setInterval(async () => {
        if (!canPollNetwork() || !isLiveTabVisible()) return;
        const modal = document.getElementById('live-fullscreen-modal');
        if (modal && !modal.classList.contains('hidden')) return;
        try {
            const { data: freshStreams } = await _supabase.from('live_streams').select('*').gt('expires_at', oneHourAgoIso);
            if (freshStreams) {
                const currentNow = Date.now();
                const seenIds = new Set();
                freshStreams.forEach(s => {
                    const sId = String(s.id);
                    seenIds.add(sId);
                    streamCacheById.set(sId, s);
                    const endedNow = isStreamEnded(s, currentNow);
                    const cardEl = liveList.querySelector(`[data-stream-id="${sId}"]`);
                    if (endedNow && cardEl) { markCardAsEnded(cardEl, s, gridMeta); return; }
                    if (!isMobileDevice && !endedNow && cardEl && cardEl.getAttribute('data-rendered-ended') !== '1') {
                        const imgEl = document.getElementById(`grid-thumb-img-${sId}`);
                        if (imgEl && s.current_frame) imgEl.src = s.current_frame;
                    }
                });
                liveList.querySelectorAll('[data-stream-id]').forEach(cardEl => {
                    const cId = cardEl.getAttribute('data-stream-id');
                    if (cId && !seenIds.has(cId)) markCardAsEnded(cardEl, streamCacheById.get(cId) || { id: cId }, gridMeta);
                });
            }
        } catch (e) {}
    }, GRID_POLL_MS);
}

export function setLiveFilter(element, category) {
    document.querySelectorAll('#live-filter-group .cat-pill').forEach(p => p.classList.remove('active'));
    element.classList.add('active');
    currentActiveFilter = category;
    loadLiveStreams();
}

export async function openLiveFullscreen(streamId, category, location, streamTitle = '', isHost = false, hostEmail = '') {
    const previousRedirectOverlay = document.getElementById('stream-redirect-overlay');
    const preservedRedirectNode = previousRedirectOverlay ? previousRedirectOverlay.cloneNode(true) : null;

    cleanupResourcesBeforeStreamSwitch();

    const preCheckIsHost = isHost || (Boolean(state.currentUserEmail) && Boolean(hostEmail) && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase());
    if (!preCheckIsHost && state.currentUserEmail) {
        const preSanction = await checkActiveStreamSanction(streamId, hostEmail, state.currentUserEmail);
        if (preSanction) { showStreamSanctionConfirmModal(preSanction); return; }
    }

    activeStreamId = streamId;
    activeStreamHostEmail = hostEmail || '';
    activeStreamChatParticipants.clear();
    isFetchingFrame = false;
    desktopChatCollapsed = false;
    ensureGiftAndDesktopStyles();

    const modal = document.getElementById('live-fullscreen-modal');
    if (modal) modal.classList.remove('hidden');

    const titleDisplay = document.getElementById('active-live-title-display');
    const hostDisplay = document.getElementById('active-live-host-display');
    const playerContainer = document.getElementById('live-stream-player-container');
    const chatInputContainer = document.getElementById('live-chat-input-container');

    if (titleDisplay) titleDisplay.textContent = `🔴 ${streamTitle || category}`;
    if (hostDisplay) hostDisplay.textContent = `📍 ${location || 'Wien / Campus'}${hostEmail ? ` • ${hostEmail.split('@')[0]}` : ''}`;

    const currentUserIsHost = isHost || (Boolean(state.currentUserEmail) && Boolean(hostEmail) && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase());
    if (!currentUserIsHost && localStream) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
    }

    let currentViewers = 1;
    let currentLikes = 0;
    let initialFrame = null;
    if (canPollNetwork()) {
        try {
            const { data: streamData, error: streamErr } = await _supabase.from('live_streams').select('*').eq('id', streamId).single();
            const fetchedHostEmail = streamData?.host_email || hostEmail;
            if (fetchedHostEmail) activeStreamHostEmail = fetchedHostEmail;
            const realIsHost = Boolean(state.currentUserEmail) && Boolean(fetchedHostEmail) && state.currentUserEmail.toLowerCase() === fetchedHostEmail.toLowerCase();

            if (!realIsHost && state.currentUserEmail) {
                const activeSanction = await checkActiveStreamSanction(streamId, fetchedHostEmail, state.currentUserEmail);
                if (activeSanction) {
                    await closeLiveFullscreen();
                    showStreamSanctionConfirmModal(activeSanction);
                    return;
                }
            }
            if (!realIsHost && (streamErr || !streamData || isStreamEnded(streamData, Date.now()))) {
                endedStreamIds.add(String(streamId));
                await redirectViewerToNextLiveStream(String(streamId), 'already-ended');
                return;
            }
            if (streamData) {
                if (streamData.host_email && !hostEmail) hostEmail = streamData.host_email;
                currentViewers = Math.max(1, Number(streamData.viewers_count) || 1);
                currentLikes = Number(streamData.likes_count) || 0;
                initialFrame = streamData.current_frame || null;

                if (realIsHost && streamData.expires_at) startHostStreamDurationWatch(streamId, streamData.expires_at);
                if (!realIsHost && activeViewerTrackedStreamId !== String(streamId)) {
                    activeViewerTrackedStreamId = String(streamId);
                    currentViewers += 1;
                    await _supabase.from('live_streams').update({ viewers_count: currentViewers }).eq('id', streamId);
                }
            }
        } catch (e) { console.warn('Viewer Count Sync Fehler:', e); }
    }

    const finalIsHost = Boolean(state.currentUserEmail) && Boolean(hostEmail) && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase();
    activeStreamHostEmail = hostEmail || activeStreamHostEmail;

    let isFollowingHost = false;
    if (!finalIsHost && activeStreamHostEmail && state.currentUserEmail && canPollNetwork()) {
        const followedSet = await loadCombinedFollowingSet();
        isFollowingHost = followedSet.has(activeStreamHostEmail.trim().toLowerCase());
    }

    syncModerationContext();
    await loadStreamModerators(activeStreamHostEmail);
    subscribeToStreamModerators(activeStreamHostEmail, refreshChatAndModerationUi);

    if (finalIsHost && !localStream && navigator.mediaDevices?.getUserMedia) {
        try {
            localStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: currentCameraFacingMode, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
                audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });
            startCanvasBroadcasting();
        } catch (_camErr) {}
    }

    let topBar = document.getElementById('live-top-overlay-bar');
    if (!topBar && playerContainer) {
        topBar = document.createElement('div');
        topBar.id = 'live-top-overlay-bar';
        topBar.className = 'live-top-overlay-bar';
        playerContainer.style.position = 'relative';
    } else if (topBar) {
        topBar.className = 'live-top-overlay-bar';
    }

    if (topBar) {
        const followLabels = getLiveFollowButtonLabels();
        const normalizedHostEmail = String(activeStreamHostEmail || '').trim().toLowerCase();
        const hostShortName = activeStreamHostEmail ? activeStreamHostEmail.split('@')[0] : 'streamer';
        const topFollowBtnHtml = (!finalIsHost && activeStreamHostEmail)
            ? `<button type="button" class="inline-follow-btn inline-follow-btn--live-top ${isFollowingHost ? 'is-following' : ''}" data-follow-email="${escapeAttr(normalizedHostEmail)}" data-follow-name="${escapeAttr(hostShortName)}" aria-pressed="${isFollowingHost}" aria-label="${isFollowingHost ? `${escapeAttr(hostShortName)} nicht mehr folgen` : `${escapeAttr(hostShortName)} folgen`}" onclick="event.stopPropagation(); window.toggleStreamHostFollow('${escapeAttr(activeStreamHostEmail)}', this)">${isFollowingHost ? followLabels.following : followLabels.follow}</button>`
            : '';

        topBar.innerHTML = `
            <div class="live-top-bar-left">
                ${topFollowBtnHtml}
                <button type="button" onclick="subscribeToCreator('${escapeAttr(hostEmail)}')" class="btn live-abo-btn" style="margin: 0; width: auto; height: 32px; background: linear-gradient(135deg, #8b5cf6, #3b82f6); color: #fff; font-size: 11px; font-weight: 900; padding: 0 14px; border-radius: 20px; border: none; cursor: pointer; box-shadow: 0 4px 15px rgba(139,92,246,0.4); display: inline-flex; align-items: center; justify-content: center; white-space: nowrap;">⭐ Abo (${SUBSCRIPTION_COST_POINTS}P<span class="live-abo-period">/Mo</span>)</button>
                <span id="webrtc-connection-badge" style="height: 26px; background: rgba(99, 102, 241, 0.25); border: 1px solid #818cf8; color: #c7d2fe; padding: 0 9px; border-radius: 999px; font-size: 10px; font-weight: 800; display: inline-flex; align-items: center; white-space: nowrap;">WebRTC...</span>
            </div>
            <div class="live-top-bar-right">
                <div id="live-likes-counter-badge" onclick="sendScreenTapLike()">❤️ <span id="live-likes-count-num">${currentLikes}</span></div>
                <div id="guaranteed-live-viewer-badge" style="pointer-events: auto; height: 32px; background: rgba(15, 23, 42, 0.85); border: 2px solid #10b981; color: #fff; padding: 0 14px; border-radius: 20px; font-size: 12px; font-weight: 900; box-shadow: 0 4px 15px rgba(0,0,0,0.5); display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap;">👥 <span id="live-viewer-count" style="color: #10b981;">${currentViewers}</span><span class="live-viewers-label"> Zuschauer</span></div>
            </div>
        `;
    }

    if (playerContainer) {
        playerContainer.onclick = (e) => {
            if (e.target.tagName === 'BUTTON' || e.target.closest('button') || e.target.closest('#live-likes-counter-badge')) return;
            sendScreenTapLikeAnim(e.clientX, e.clientY);
        };

        if (finalIsHost && localStream) {
            playerContainer.innerHTML = `
                <video id="active-web-rtc-video" autoplay playsinline muted style="width: 100%; height: 100%; object-fit: cover; background: #000; position: absolute; top:0; left:0;"></video>
                <div style="position: absolute; bottom: 14px; left: 50%; transform: translateX(-50%); z-index: 99998; display: flex; gap: 8px; flex-wrap: wrap; justify-content: center;">
                    <button type="button" id="host-mic-toggle-btn" onclick="toggleHostMicrophone()" style="background: rgba(15,23,42,0.86); border: 1px solid rgba(255,255,255,0.28); color: #fff; font-size: 11px; font-weight: 800; padding: 7px 12px; border-radius: 999px; cursor: pointer;">${isHostMicMuted ? '🔇 Mikro aus' : '🎤 Mikro an'}</button>
                    <button type="button" id="host-cam-toggle-btn" onclick="toggleHostCamera()" style="background: rgba(15,23,42,0.86); border: 1px solid rgba(255,255,255,0.28); color: #fff; font-size: 11px; font-weight: 800; padding: 7px 12px; border-radius: 999px; cursor: pointer;">${isHostCamHidden ? '🚫 Kamera aus' : '📷 Kamera an'}</button>
                    <button type="button" id="host-cam-switch-btn" onclick="switchHostCamera()" style="background: rgba(15,23,42,0.86); border: 1px solid rgba(255,255,255,0.28); color: #fff; font-size: 11px; font-weight: 800; padding: 7px 12px; border-radius: 999px; cursor: pointer;">🔄 Kamera drehen</button>
                </div>
            `;
            const vidEl = document.getElementById('active-web-rtc-video');
            if (vidEl && localStream) { vidEl.srcObject = localStream; vidEl.play().catch(() => {}); }
        } else {
            playerContainer.innerHTML = `
                <img id="active-stream-image-view" src="" style="width: 100%; height: 100%; object-fit: cover; background: #000; position: absolute; top:0; left:0; z-index: 1; display: ${initialFrame ? 'block' : 'none'};" alt="Live Stream">
                <video id="active-webrtc-viewer-video" autoplay playsinline style="width: 100%; height: 100%; object-fit: cover; background: #000; position: absolute; top:0; left:0; z-index: 2; display: none;"></video>
                <div id="webrtc-status-msg" style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); color: #fff; font-size: 13px; background: rgba(0,0,0,0.85); padding: 10px 20px; border-radius: 10px; z-index: 6; border: 1px solid var(--border);">${initialFrame ? 'Verbinde WebRTC-Stream... 🔴' : 'Warte auf Live-Bild des Hosts... 🔴'}</div>
            `;
            if (initialFrame) applyStreamFrameToViewer(initialFrame);
        }

        if (topBar) playerContainer.appendChild(topBar);
        if (preservedRedirectNode instanceof HTMLElement) playerContainer.appendChild(preservedRedirectNode);
    }

    initWebRtcSignaling(streamId, finalIsHost);
    startLiveInactivityWatch(streamId, finalIsHost);
    if (!finalIsHost) {
        subscribeToActiveStreamStatus(streamId);
        subscribeToStreamModerations(streamId, hostEmail);
    }

    if (viewerInterval) clearInterval(viewerInterval);
    viewerInterval = setInterval(async () => {
        if (!activeStreamId || !canPollNetwork()) return;
        try {
            const { data: sData, error: sErr } = await _supabase.from('live_streams').select('*').eq('id', activeStreamId).single();
            const streamEndedOrMissing = sErr || !sData || isStreamEnded(sData, Date.now());
            const checkIsHost = Boolean(state.currentUserEmail) && Boolean(sData?.host_email) && state.currentUserEmail.toLowerCase() === sData.host_email.toLowerCase();

            if (!checkIsHost && streamEndedOrMissing) { await handleActiveStreamEnded(activeStreamId, 'host'); return; }

            if (!checkIsHost && state.currentUserEmail) {
                const activeSanction = await checkActiveStreamSanction(activeStreamId, sData?.host_email || hostEmail, state.currentUserEmail);
                if (activeSanction) { await handleViewerSanctioned(activeSanction); return; }

                const activeMute = await checkActiveChatMute(activeStreamId, sData?.host_email || hostEmail, state.currentUserEmail);
                if (activeMute) {
                    if (!activeChatMuteRecord || String(activeChatMuteRecord.id) !== String(activeMute.id)) applyViewerChatMuteUi(activeMute);
                } else if (activeChatMuteRecord) {
                    clearViewerChatMuteUi();
                }
            }

            if (sData) {
                const vSpan = document.getElementById('live-viewer-count');
                if (vSpan) vSpan.textContent = Math.max(1, Number(sData.viewers_count) || 1);
                const lSpan = document.getElementById('live-likes-count-num');
                if (lSpan) lSpan.textContent = sData.likes_count || 0;

                const viewerVideo = document.getElementById('active-webrtc-viewer-video');
                const isWebRtcPlaying = Boolean(viewerVideo && viewerVideo.style.display === 'block' && viewerVideo.srcObject);
                if (!checkIsHost && !isWebRtcPlaying && sData.current_frame) applyStreamFrameToViewer(sData.current_frame);
            }
        } catch (err) {}
    }, VIEWER_POLL_MS);

    if (framePollInterval) clearInterval(framePollInterval);
    if (!finalIsHost) {
        framePollInterval = setInterval(async () => {
            if (!activeStreamId || !canPollNetwork() || isFetchingFrame) return;
            const viewerVideo = document.getElementById('active-webrtc-viewer-video');
            if (viewerVideo && viewerVideo.style.display === 'block' && viewerVideo.srcObject) return;
            isFetchingFrame = true;
            try {
                const { data: fData } = await _supabase.from('live_streams').select('current_frame').eq('id', activeStreamId).single();
                if (fData && fData.current_frame) applyStreamFrameToViewer(fData.current_frame);
            } catch (e) {} finally { isFetchingFrame = false; }
        }, FRAME_POLL_MS);
    }

    if (chatInputContainer) {
        if (finalIsHost) {
            chatInputContainer.innerHTML = `
                <div style="display: flex; gap: 6px; width: 100%; margin-bottom: 4px; flex-wrap: wrap;">
                    <button type="button" class="btn" style="background: #ef4444; color: #fff; font-weight: 900; font-size: 11px; padding: 8px; border-radius: 8px; flex: 1; min-width: 95px; margin: 0; border: none; cursor: pointer; box-shadow: 0 4px 12px rgba(239,68,68,0.4);" onclick="terminateActiveStream()">🛑 Beenden</button>
                    <button type="button" class="btn" style="background: linear-gradient(135deg, #f59e0b, #ec4899); color: #fff; font-weight: 900; font-size: 11px; padding: 8px 9px; border-radius: 8px; width: auto; margin: 0; border: none; cursor: pointer;" onclick="openCreatorStudioModal()">💎 Studio</button>
                    <button type="button" class="btn" style="background: linear-gradient(135deg, #10b981, #059669); color: #fff; font-weight: 900; font-size: 11px; padding: 8px 9px; border-radius: 8px; width: auto; margin: 0; border: none; cursor: pointer; box-shadow: 0 4px 12px rgba(16,185,129,0.35);" onclick="openLiveModeratorManager()">🛡️ Mods</button>
                    <button type="button" class="btn" style="background: linear-gradient(135deg, #6366f1, #4f46e5); color: #fff; font-weight: 900; font-size: 11px; padding: 8px 9px; border-radius: 8px; width: auto; margin: 0; border: none; cursor: pointer; box-shadow: 0 4px 12px rgba(99,102,241,0.35);" onclick="openMuteModal()">🔇 Mute</button>
                    <button type="button" class="btn" style="background: linear-gradient(135deg, #f59e0b, #d97706); color: #0f172a; font-weight: 900; font-size: 11px; padding: 8px 9px; border-radius: 8px; width: auto; margin: 0; border: none; cursor: pointer; box-shadow: 0 4px 12px rgba(245,158,11,0.35);" onclick="openTimeoutModal()">⏳ Timeout</button>
                    <button type="button" class="btn" style="background: linear-gradient(135deg, #dc2626, #991b1b); color: #fff; font-weight: 900; font-size: 11px; padding: 8px 9px; border-radius: 8px; width: auto; margin: 0; border: none; cursor: pointer; box-shadow: 0 4px 12px rgba(220,38,38,0.35);" onclick="openBanModal()">🚫 Bannen</button>
                </div>
                <div style="display: flex; gap: 4px; width: 100%;">
                    <input type="text" id="live-chat-input" placeholder="Als Host schreiben..." style="margin: 0; font-size: 11px; padding: 8px 10px; flex: 1;" onkeydown="if(event.key==='Enter') sendLiveChatMessage()">
                    <button type="button" id="live-chat-send-btn" class="btn" style="width: auto; margin: 0; padding: 0 12px; font-size: 11px; font-weight: 800;" onclick="sendLiveChatMessage()">Senden</button>
                </div>
            `;
        } else {
            renderViewerChatInputBar(hostEmail);
        }
    }

    if (!finalIsHost && state.currentUserEmail) {
        const initialMute = await checkActiveChatMute(streamId, hostEmail, state.currentUserEmail);
        if (initialMute) applyViewerChatMuteUi(initialMute);
        else clearViewerChatMuteUi();
    }

    const chatMessagesEl = document.getElementById('live-chat-messages');
    if (chatMessagesEl) {
        chatMessagesEl.style.cssText = 'height: 168px; min-height: 168px; max-height: 168px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; box-sizing: border-box;';
        chatMessagesEl.innerHTML = `<div id="chat-status-msg" style="color: var(--text-muted); text-align: center; padding: 10px; font-size: 11px;">Chat verbunden 💬</div>`;
    }

    applyDesktopChatLayout();
    setTimeout(() => applyDesktopChatLayout(), 60);

    await loadExistingChatMessages(streamId, true);

    if (chatChannel) _supabase.removeChannel(chatChannel);
    chatChannel = _supabase
        .channel(`public:live_chat_messages:stream_id=eq.${streamId}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'live_chat_messages', filter: `stream_id=eq.${streamId}` }, payload => {
            appendMessageToChatUI(payload.new, false);
        })
        .subscribe();

    if (chatPollInterval) clearInterval(chatPollInterval);
    chatPollInterval = setInterval(() => {
        if (!canPollNetwork()) return;
        loadExistingChatMessages(streamId, false);
    }, CHAT_POLL_MS);
}

export async function redirectViewerToNextLiveStream(endedStreamId, reason = 'host') {
    endedStreamIds.add(String(endedStreamId));
    cleanupResourcesBeforeStreamSwitch();
    activeViewerTrackedStreamId = null;

    if (!canPollNetwork()) {
        await closeLiveFullscreen();
        return null;
    }

    try {
        const nowIso = new Date().toISOString();
        const nowMs = Date.now();
        const { data: candidates } = await _supabase.from('live_streams').select('*').gt('expires_at', nowIso).neq('id', endedStreamId).order('viewers_count', { ascending: false }).limit(20);

        const activeCandidates = (candidates || []).filter((s) => {
            if (!s || !s.id || String(s.id) === String(endedStreamId) || isStreamEnded(s, nowMs)) return false;
            if (state.currentUserEmail && s.host_email && s.host_email.toLowerCase() === state.currentUserEmail.toLowerCase()) return false;
            return true;
        });

        let followedSet = new Set();
        if (activeCandidates.length > 1 && state.currentUserEmail) {
            followedSet = await loadCombinedFollowingSet();
        }

        activeCandidates.sort((a, b) => {
            const aFollowed = followedSet.has((a.host_email || '').toLowerCase()) ? 1 : 0;
            const bFollowed = followedSet.has((b.host_email || '').toLowerCase()) ? 1 : 0;
            if (bFollowed !== aFollowed) return bFollowed - aFollowed;
            const aViewers = Number(a.viewers_count) || 0;
            const bViewers = Number(b.viewers_count) || 0;
            if (bViewers !== aViewers) return bViewers - aViewers;
            return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
        });

        if (activeCandidates.length > 0) {
            const next = activeCandidates[0];
            await openLiveFullscreen(String(next.id), next.category || 'Live Stream', next.location || 'Wien / Campus', next.title || 'Campus Stream', false, next.host_email || '');
            showStreamRedirectOverlay(next, reason);
            return next;
        } else {
            const endMessage = reason === 'already-ended'
                ? 'Dieser Live-Stream ist bereits beendet. Aktuell ist kein weiterer Stream live.'
                : 'Dieser Live-Stream wurde vom Host beendet. Aktuell ist kein weiterer Stream live.';
            activeStreamId = null;
            await closeLiveFullscreen();
            alert(endMessage);
            return null;
        }
    } catch (e) {
        activeStreamId = null;
        await closeLiveFullscreen();
        return null;
    }
}

window.sendScreenTapLike = async function() {
    resetLiveInactivityTimer();
    if (!activeStreamId) return;
    if (!canPollNetwork()) { renderOfflineBanner(true); return; }
    try {
        const { data } = await _supabase.from('live_streams').select('likes_count, host_email').eq('id', activeStreamId).single();
        const newLikes = (data?.likes_count || 0) + 1;
        await _supabase.from('live_streams').update({ likes_count: newLikes }).eq('id', activeStreamId);
        const lSpan = document.getElementById('live-likes-count-num');
        if (lSpan) lSpan.textContent = newLikes;

        if (data?.host_email) {
            const isOwnStream = state.currentUserEmail && state.currentUserEmail.toLowerCase() === data.host_email.toLowerCase();
            if (!isOwnStream) await awardHostLogicPoints(data.host_email, 1);
        }
    } catch (e) { if (isNetworkError(e)) renderOfflineBanner(true); }
};

function sendScreenTapLikeAnim(clientX, clientY) {
    sendScreenTapLike();
    const heart = document.createElement('div');
    heart.innerHTML = '❤️';
    heart.style.cssText = `position: fixed; left: ${clientX - 15}px; top: ${clientY - 15}px; font-size: 28px; z-index: 999999; pointer-events: none; transition: transform 0.8s ease-out, opacity 0.8s ease-out; transform: scale(0.5) translateY(0); opacity: 1;`;
    document.body.appendChild(heart);
    setTimeout(() => { heart.style.transform = `scale(1.4) translateY(-120px) rotate(${Math.random() * 40 - 20}deg)`; heart.style.opacity = '0'; }, 30);
    setTimeout(() => heart.remove(), 850);
}

window.handlePureLogicLogoClick = async function() {
    if (activeStreamId) await closeLiveFullscreen();
};

document.addEventListener('DOMContentLoaded', () => {
    ensureLiveRankingButtonInLiveTab();
    document.querySelectorAll('.logo, #logo, [onclick*="Home"], [onclick*="feed"]').forEach(el => {
        const origOnClick = el.onclick;
        el.onclick = async (e) => {
            if (activeStreamId) await closeLiveFullscreen();
            if (origOnClick) origOnClick(e);
        };
    });
});

async function loadExistingChatMessages(streamId, isInitialLoad = false) {
    if (!canPollNetwork()) return;
    try {
        const { data: messages, error } = await _supabase.from('live_chat_messages').select('*').eq('stream_id', streamId).order('created_at', { ascending: true }).limit(100);
        if (!error && messages) {
            const chatList = document.getElementById('live-chat-messages');
            if (!chatList) return;
            const existingIds = new Set(Array.from(chatList.querySelectorAll('[data-msg-id]')).map(el => el.getAttribute('data-msg-id')));
            messages.forEach(msg => {
                if (isInitialLoad && ((msg.message_text?.includes('🎁') && msg.message_text?.includes('GESENDET')) || (msg.message_text?.includes('💸') && msg.message_text?.includes('CHEER')))) {
                    animatedGiftMsgIds.add(String(msg.id || `${msg.sender_email}_${msg.message_text}_${msg.created_at}`));
                }
                if (!existingIds.has(String(msg.id))) appendMessageToChatUI(msg, isInitialLoad);
            });
        }
    } catch (e) {}
}

function appendMessageToChatUI(msg, skipGiftAnimation = false) {
    const chatList = document.getElementById('live-chat-messages');
    if (!chatList) return;
    document.getElementById('chat-status-msg')?.remove();

    const rawSenderEmail = String(msg.sender_email || '').trim().toLowerCase();
    if (rawSenderEmail) {
        activeStreamChatParticipants.add(rawSenderEmail);
        syncModerationContext();
    }

    const sender = msg.sender_email ? msg.sender_email.split('@')[0] : 'User';
    const isMe = state.currentUserEmail && msg.sender_email && msg.sender_email.toLowerCase() === state.currentUserEmail.toLowerCase();
    const isHostSender = Boolean(activeStreamHostEmail && rawSenderEmail === activeStreamHostEmail.toLowerCase());
    const isModSender = Boolean(!isHostSender && rawSenderEmail && isStreamModerator(rawSenderEmail, activeStreamHostEmail));
    const color = isHostSender ? '#f59e0b' : isModSender ? '#34d399' : isMe ? '#10b981' : '#818cf8';
    const roleBadge = isHostSender
        ? `<span style="background: rgba(245, 158, 11, 0.22); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.45); border-radius: 4px; padding: 0 4px; font-size: 9px; font-weight: 900; margin-right: 4px;">HOST</span>`
        : isModSender
            ? `<span style="background: rgba(16, 185, 129, 0.2); color: #6ee7b7; border: 1px solid rgba(16, 185, 129, 0.45); border-radius: 4px; padding: 0 4px; font-size: 9px; font-weight: 900; margin-right: 4px;">🛡️ MOD</span>`
            : '';

    const canModerateTarget = canCurrentUserModerateStream() && rawSenderEmail && !isHostSender && (!state.currentUserEmail || rawSenderEmail !== state.currentUserEmail.toLowerCase()) && (isCurrentUserStreamHost() || !isModSender);
    const canHostAssignMod = isCurrentUserStreamHost() && rawSenderEmail && !isHostSender && (!state.currentUserEmail || rawSenderEmail !== state.currentUserEmail.toLowerCase());

    const msgDiv = document.createElement('div');
    msgDiv.setAttribute('data-msg-id', msg.id);
    msgDiv.style.cssText = 'background: rgba(255,255,255,0.06); padding: 4px 8px; border-radius: 6px; font-size: 11px; line-height: 1.35; word-break: break-word; flex-shrink: 0; display: flex; align-items: flex-start; justify-content: space-between; gap: 6px;';
    msgDiv.innerHTML = `
        <span style="flex: 1; min-width: 0;">${roleBadge}<strong style="color: ${color};">${escapeHtml(sender)}:</strong> ${msg.message_text}</span>
        ${(canModerateTarget || canHostAssignMod) ? `
            <span style="display: inline-flex; gap: 4px; flex-shrink: 0;">
                ${canHostAssignMod ? `<button type="button" onclick="event.stopPropagation(); openLiveModeratorManager('${escapeAttr(rawSenderEmail)}')" title="Moderator ernennen oder verwalten" aria-label="Moderatoren-Rolle für ${escapeAttr(sender)} verwalten" style="background: rgba(16, 185, 129, 0.22); border: 1px solid rgba(16, 185, 129, 0.55); color: #6ee7b7; border-radius: 6px; padding: 1px 6px; font-size: 10px; font-weight: 800; cursor: pointer;">🛡️</button>` : ''}
                ${canModerateTarget ? `<button type="button" onclick="event.stopPropagation(); openMuteModal('${escapeAttr(rawSenderEmail)}')" title="Im Chat stummschalten" aria-label="${escapeAttr(sender)} im Chat stummschalten" style="background: rgba(99, 102, 241, 0.24); border: 1px solid rgba(129, 140, 248, 0.55); color: #c7d2fe; border-radius: 6px; padding: 1px 6px; font-size: 10px; font-weight: 800; cursor: pointer;">🔇</button>` : ''}
                ${canModerateTarget ? `<button type="button" onclick="event.stopPropagation(); openTimeoutModal('${escapeAttr(rawSenderEmail)}')" title="Zuschauer-Timeout vergeben" aria-label="Timeout für ${escapeAttr(sender)} vergeben" style="background: rgba(245, 158, 11, 0.22); border: 1px solid rgba(245, 158, 11, 0.55); color: #fbbf24; border-radius: 6px; padding: 1px 6px; font-size: 10px; font-weight: 800; cursor: pointer;">⏳</button>` : ''}
                ${canModerateTarget ? `<button type="button" onclick="event.stopPropagation(); openBanModal('${escapeAttr(rawSenderEmail)}')" title="Zuschauer bannen" aria-label="${escapeAttr(sender)} bannen" style="background: rgba(239, 68, 68, 0.22); border: 1px solid rgba(239, 68, 68, 0.55); color: #fca5a5; border-radius: 6px; padding: 1px 6px; font-size: 10px; font-weight: 800; cursor: pointer;">🚫</button>` : ''}
            </span>
        ` : ''}
    `;

    chatList.appendChild(msgDiv);
    chatList.scrollTop = chatList.scrollHeight;
    if (!skipGiftAnimation) triggerGiftAnimationIfNeeded(msg);
}

export async function sendLiveChatMessage() {
    resetLiveInactivityTimer();
    const input = document.getElementById('live-chat-input');
    if (!input) return;
    const msgText = input.value.trim();
    if (!msgText) return;

    if (!state.currentUserEmail) { alert('Bitte logge dich ein, um im Chat zu schreiben.'); return; }
    if (!activeStreamId) { alert('Kein aktiver Stream verbunden!'); return; }

    if (!isCurrentUserStreamHost()) {
        const activeMute = await checkActiveChatMute(activeStreamId, activeStreamHostEmail, state.currentUserEmail);
        if (activeMute) {
            applyViewerChatMuteUi(activeMute);
            alert(`🔇 Du bist im Chat aktuell stummgeschaltet (${formatRemainingTimeoutLabel(activeMute.expires_at)} verbleibend).\nGrund: ${activeMute.reason || 'Chat-Regeln beachten'}`);
            return;
        }
    }

    if (!validateInputOrAlert(msgText)) return;
    if (!canPollNetwork()) {
        renderOfflineBanner(true);
        alert('Keine Internetverbindung. Nachricht konnte nicht gesendet werden.');
        return;
    }

    try {
        const { error } = await _supabase.from('live_chat_messages').insert([{
            id: crypto.randomUUID(),
            stream_id: activeStreamId,
            sender_email: state.currentUserEmail,
            message_text: msgText,
            created_at: new Date().toISOString()
        }]);
        if (error) {
            if (isNetworkError(error)) renderOfflineBanner(true);
            alert('Fehler beim Senden der Nachricht: ' + error.message);
            return;
        }
        input.value = '';
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
    }
}

window.openGiftsGalleryModal = function(hostEmail) {
    resetLiveInactivityTimer();
    getAudioContext();
    let modal = document.getElementById('gifts-gallery-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'gifts-gallery-modal';
        modal.className = 'hidden';
        modal.style.cssText = 'position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.85); z-index: 20000; display: flex; justify-content: center; align-items: center; backdrop-filter: blur(6px);';
        modal.innerHTML = `<div style="background: var(--card); border: 1px solid var(--border); width: 92%; max-width: 420px; height: 82vh; border-radius: 20px; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 20px 40px rgba(0,0,0,0.8);"><div style="padding: 16px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; background: rgba(255,255,255,0.02);"><div><h3 style="font-size: 16px; font-weight: 900; color: #fff; margin: 0;">🎁 Campus Geschenke-Galerie</h3><p style="font-size: 10px; color: var(--text-muted); margin: 2px 0 0 0;">Der Streamer erhält doppelte Ranking- & Campus-Punkte (2×)!</p></div><button type="button" onclick="closeGiftsGalleryModal()" style="background: none; border: none; color: var(--text-muted); font-size: 20px; cursor: pointer;">&times;</button></div><div id="gifts-grid-container" style="flex: 1; overflow-y: auto; padding: 14px; display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px;"></div><div style="padding: 12px 16px; border-top: 1px solid var(--border); background: rgba(0,0,0,0.3); text-align: center;"><span style="font-size: 10px; color: var(--text-muted);">Jedes Geschenk spielt seinen eigenen Sound & Animation ab! 🔊✨</span></div></div>`;
        document.body.appendChild(modal);
    }
    modal.classList.remove('hidden');
    renderGiftsGrid(hostEmail);
};

window.closeGiftsGalleryModal = function() {
    document.getElementById('gifts-gallery-modal')?.classList.add('hidden');
};

function renderGiftsGrid(hostEmail) {
    const grid = document.getElementById('gifts-grid-container');
    if (!grid) return;
    grid.innerHTML = '';
    campusGifts.forEach(gift => {
        const card = document.createElement('div');
        card.style.cssText = 'background: rgba(255,255,255,0.03); border: 1px solid var(--border); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 6px; cursor: pointer; transition: all 0.2s ease;';
        card.onmouseover = () => { card.style.borderColor = 'var(--primary)'; card.style.background = 'rgba(99,102,241,0.08)'; };
        card.onmouseout = () => { card.style.borderColor = 'var(--border)'; card.style.background = 'rgba(255,255,255,0.03)'; };
        card.onclick = () => sendLiveGift(gift.name, gift.cost, hostEmail, gift);
        card.innerHTML = `<div style="font-size: 28px;">${gift.name.split(' ').pop()}</div><div style="font-size: 12px; font-weight: 800; color: #fff;">${gift.name}</div><div style="font-size: 11px; font-weight: 900; color: #f59e0b; background: rgba(245,158,11,0.15); padding: 2px 8px; border-radius: 10px; border: 1px solid rgba(245,158,11,0.3);">⚡ ${gift.cost} P (Host: +${gift.cost * 2} P)</div>`;
        grid.appendChild(card);
    });
}

export async function subscribeToCreator(creatorEmail) {
    resetLiveInactivityTimer();
    if (!state.currentUserEmail) { alert('Bitte logge dich ein, um einen Creator zu abonnieren.'); return; }
    if (creatorEmail && state.currentUserEmail.toLowerCase() === creatorEmail.toLowerCase()) { alert('Du kannst deinen eigenen Kanal nicht abonnieren! 😉'); return; }
    if (!canPollNetwork()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Abo aktuell nicht möglich.'); return; }
    if (!confirm(`Möchtest du diesen Creator für 1 Monat abonnieren? Kosten: ${SUBSCRIPTION_COST_POINTS} Campus-Punkte ⚡ (Streamer erhält ${SUBSCRIPTION_RANKING_POINTS.toLocaleString('de-AT')} Monatsranking-Punkte!)`)) return;

    try {
        const { data: myData, error: myErr } = await _supabase.from('users').select('logic_score').eq('email', state.currentUserEmail).single();
        if (myErr || !myData || (myData.logic_score || 0) < SUBSCRIPTION_COST_POINTS) {
            alert(`Du hast nicht genügend Campus-Punkte! Ein Abo kostet ${SUBSCRIPTION_COST_POINTS} P.`);
            return;
        }
        const newMyScore = myData.logic_score - SUBSCRIPTION_COST_POINTS;
        await _supabase.from('users').update({ logic_score: newMyScore }).eq('email', state.currentUserEmail);
        const scoreBadge = document.getElementById('score');
        if (scoreBadge) scoreBadge.textContent = `${newMyScore} P`;
        const pointsPageBadge = document.getElementById('points-page-score-badge');
        if (pointsPageBadge) pointsPageBadge.textContent = `${newMyScore} P`;
        if (creatorEmail) await awardHostLogicPoints(creatorEmail, SUBSCRIPTION_COST_POINTS);

        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        await _supabase.from('channel_subscriptions').upsert([{ subscriber_email: state.currentUserEmail, creator_email: creatorEmail, monthly_points: SUBSCRIPTION_RANKING_POINTS, expires_at: expiresAt }], { onConflict: 'subscriber_email, creator_email' });

        if (activeStreamId) {
            await _supabase.from('live_chat_messages').insert([{
                id: crypto.randomUUID(),
                stream_id: activeStreamId,
                sender_email: state.currentUserEmail,
                message_text: `⭐ HAT DEN STREAMER ABONNIERT! (+${SUBSCRIPTION_RANKING_POINTS.toLocaleString('de-AT')} Monatsranking-P) 🎉`,
                created_at: new Date().toISOString()
            }]);
        }
        alert(`Abo erfolgreich abgeschlossen! Der Streamer erhält ${SUBSCRIPTION_RANKING_POINTS.toLocaleString('de-AT')} Punkte im monatlichen Streamer-Ranking. 🎉`);
    } catch (err) { if (isNetworkError(err)) renderOfflineBanner(true); }
}

export async function sendLiveGift(giftName, cost, hostEmail, matchedGift = null) {
    resetLiveInactivityTimer();
    getAudioContext();
    if (!state.currentUserEmail) { alert('Bitte logge dich ein, um Geschenke zu senden.'); return; }
    if (hostEmail && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase()) { alert('Du kannst dir selbst keine Geschenke senden! 😉'); return; }
    if (!canPollNetwork()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Geschenk kann aktuell nicht gesendet werden.'); return; }

    try {
        const { data: myData, error: myErr } = await _supabase.from('users').select('logic_score').eq('email', state.currentUserEmail).single();
        if (myErr || !myData || (myData.logic_score || 0) < cost) {
            alert(`Du hast nicht genügend Campus-Punkte! Dieses Geschenk kostet ${cost} P.`);
            return;
        }
        const newMyScore = myData.logic_score - cost;
        await _supabase.from('users').update({ logic_score: newMyScore }).eq('email', state.currentUserEmail);
        const scoreBadge = document.getElementById('score');
        if (scoreBadge) scoreBadge.textContent = `${newMyScore} P`;
        const pointsPageBadge = document.getElementById('points-page-score-badge');
        if (pointsPageBadge) pointsPageBadge.textContent = `${newMyScore} P`;

        if (hostEmail) await awardHostLogicPoints(hostEmail, cost * 2);
        closeGiftsGalleryModal();

        const giftMessageText = `🎁 HAT ${giftName.toUpperCase()} (${cost} P) GESENDET! 🎉`;
        const giftMsgId = crypto.randomUUID();
        animatedGiftMsgIds.add(giftMsgId);
        playLiveGiftAnimation(giftMessageText, state.currentUserEmail || 'Du', matchedGift);

        if (activeStreamId) {
            await _supabase.from('live_chat_messages').insert([{ id: giftMsgId, stream_id: activeStreamId, sender_email: state.currentUserEmail, message_text: giftMessageText, created_at: new Date().toISOString() }]);
        }
    } catch (err) { if (isNetworkError(err)) renderOfflineBanner(true); }
}

export async function terminateActiveStream() {
    if (!confirm('Möchtest du deinen Live-Stream wirklich beenden?')) return;
    if (broadcastInterval) clearInterval(broadcastInterval);
    if (framePollInterval) clearInterval(framePollInterval);
    if (gridPollInterval) clearInterval(gridPollInterval);
    isFetchingFrame = false;
    if (streamLimitCheckInterval) { clearInterval(streamLimitCheckInterval); streamLimitCheckInterval = null; }
    stopLiveInactivityWatch();

    const streamIdToEnd = activeStreamId ? String(activeStreamId) : null;
    if (streamIdToEnd) {
        endedStreamIds.add(streamIdToEnd);
        sendWebRtcSignal({ type: 'stream-ended', streamId: streamIdToEnd, reason: 'host' });
        const liveList = document.getElementById('live-streams-list');
        const cardEl = liveList?.querySelector(`[data-stream-id="${streamIdToEnd}"]`);
        if (cardEl) markCardAsEnded(cardEl, { id: streamIdToEnd }, { followedSet: new Set(), avatarMap: {}, isMobileDevice: (window.innerWidth <= 768) || (navigator.maxTouchPoints > 0) });
    }

    if (canPollNetwork() && streamIdToEnd) {
        try {
            const nowIso = new Date().toISOString();
            const { error: updErr } = await _supabase.from('live_streams').update({ status: 'ended', stream_url: 'ended', expires_at: nowIso }).eq('id', streamIdToEnd);
            if (updErr) await _supabase.from('live_streams').update({ expires_at: nowIso }).eq('id', streamIdToEnd);
        } catch (err) {}
    }

    await closeLiveFullscreen();
}

export async function closeLiveFullscreen() {
    if (viewerInterval) clearInterval(viewerInterval);
    if (chatPollInterval) clearInterval(chatPollInterval);
    if (broadcastInterval) clearInterval(broadcastInterval);
    if (framePollInterval) clearInterval(framePollInterval);
    if (gridPollInterval) clearInterval(gridPollInterval);
    isFetchingFrame = false;
    if (streamLimitCheckInterval) { clearInterval(streamLimitCheckInterval); streamLimitCheckInterval = null; }
    if (redirectToastTimer) { clearTimeout(redirectToastTimer); redirectToastTimer = null; }

    stopLiveInactivityWatch();
    clearViewerChatMuteUi();
    closeTimeoutModal();
    closeMuteModal();
    closeBanModal();
    closeModeratorManagerModal();
    closeCheerTipModal();
    closeCreatorStudioModal();

    if (chatChannel) { try { _supabase.removeChannel(chatChannel); } catch (_e) {} chatChannel = null; }
    if (streamStatusChannel) { try { _supabase.removeChannel(streamStatusChannel); } catch (_e) {} streamStatusChannel = null; }
    if (streamModerationChannel) { try { _supabase.removeChannel(streamModerationChannel); } catch (_e) {} streamModerationChannel = null; }
    clearStreamModerators();

    cleanupAllWebRtcConnections(true);

    document.getElementById('stream-15min-warning-banner')?.remove();
    document.getElementById('stream-redirect-overlay')?.remove();
    document.getElementById('webrtc-unmute-prompt-btn')?.remove();
    document.getElementById('viewer-mute-toggle-btn')?.remove();

    const trackedId = activeViewerTrackedStreamId;
    activeViewerTrackedStreamId = null;

    if (activeStreamId && canPollNetwork() && trackedId === String(activeStreamId)) {
        try {
            const { data: sData } = await _supabase.from('live_streams').select('viewers_count, host_email').eq('id', activeStreamId).single();
            if (sData) {
                const isHost = state.currentUserEmail && sData.host_email && state.currentUserEmail.toLowerCase() === sData.host_email.toLowerCase();
                if (!isHost) {
                    await _supabase.from('live_streams').update({ viewers_count: Math.max(1, (sData.viewers_count || 1) - 1) }).eq('id', activeStreamId);
                }
            }
        } catch (e) {}
    }

    document.getElementById('live-fullscreen-modal')?.classList.add('hidden');
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
    }

    activeStreamId = null;
    activeStreamHostEmail = '';
    activeStreamChatParticipants.clear();
    activeStreamExpiresAtMs = null;
    warningShownForStreamId = null;
    isRedirectingAfterEnd = false;
    isHostMicMuted = false;
    isHostCamHidden = false;
    loadLiveStreams();
}

window.loadLiveStreams = loadLiveStreams;
window.handlePreLiveCheck = handlePreLiveCheck;
window.closePreLivePreview = closePreLivePreview;
window.selectMainPreviewCategory = selectMainPreviewCategory;
window.confirmAndStartLiveStream = confirmAndStartLiveStream;
window.setLiveFilter = setLiveFilter;
window.openLiveFullscreen = openLiveFullscreen;
window.closeLiveFullscreen = closeLiveFullscreen;
window.terminateActiveStream = terminateActiveStream;
window.redirectViewerToNextLiveStream = redirectViewerToNextLiveStream;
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
window.resetLiveInactivityTimer = resetLiveInactivityTimer;
window.getLiveInactivityStatus = () => ({
    activeStreamId,
    isHost: inactivityIsHost,
    idleMs: Date.now() - lastLiveActivityAt,
    remainingMs: Math.max(0, INACTIVITY_TIMEOUT_MS - (Date.now() - lastLiveActivityAt))
});