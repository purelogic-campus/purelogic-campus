// js/features/podcast-room.js • Audio-Only / Podcast-Raum (Bühne, Hand heben, Co-Sprecher WebRTC & Audio-Visualizer)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import './podcast-i18n.js';

const WEBRTC_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];

let roomContext = {
  streamId: null,
  hostEmail: '',
  title: '',
  category: '',
  location: '',
  podcastTopic: '',
  isHost: false,
  canModerate: false,
  hostMicMuted: false,
  myPeerId: '',
  onSendSignal: null,
  onUserActivity: null,
  onToggleHostMic: null
};

let speakersList = [];
let speakersChannel = null;
let speakersPollInterval = null;
const avatarCache = new Map();

let coSpeakerLocalStream = null;
let isCoSpeakerSelfMuted = false;
let isOnStageAsSpeaker = false;
const coSpeakerOutgoingPeers = new Map();
const coSpeakerOutgoingPendingIce = new Map();
const coSpeakerIncomingPeers = new Map();
const coSpeakerIncomingPendingIce = new Map();
const coSpeakerAudioElements = new Map();

let analyserAudioCtx = null;
const streamAnalysers = new Map();
let visualizerInterval = null;

function pt(key, fallback) {
  try {
    const lang = (
      localStorage.getItem('pure_logic_lang') ||
      localStorage.getItem('lang') ||
      localStorage.getItem('preferred_lang') ||
      'de'
    ).toLowerCase();
    const dict = window.translations?.[lang] || window.translations?.de || {};
    return dict[key] || fallback;
  } catch (_e) {
    return fallback;
  }
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function canUseNetwork() { return typeof navigator === 'undefined' || navigator.onLine !== false; }

function getDefaultAvatar(email) {
  const clean = String(email || 'campus').trim().toLowerCase();
  return `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(clean)}`;
}

function notifyActivity() {
  if (typeof roomContext.onUserActivity === 'function') roomContext.onUserActivity();
}

export function isPodcastStream(streamObj) {
  if (!streamObj) return false;
  if (String(streamObj.stream_mode || '').toLowerCase() === 'audio') return true;
  const cat = String(streamObj.category || '').toLowerCase();
  return cat.includes('podcast') || cat.includes('🎙️');
}

function getOrCreateVisualizerContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!analyserAudioCtx) {
    try { analyserAudioCtx = new AudioCtx(); } catch (_e) { return null; }
  }
  if (analyserAudioCtx.state === 'suspended') analyserAudioCtx.resume().catch(() => {});
  return analyserAudioCtx;
}

export function attachPodcastAudioAnalyser(key, mediaStream) {
  if (!key || !mediaStream || typeof mediaStream.getAudioTracks !== 'function') return;
  const audioTracks = mediaStream.getAudioTracks();
  if (!audioTracks || audioTracks.length === 0) return;
  const ctx = getOrCreateVisualizerContext();
  if (!ctx) return;

  try {
    if (streamAnalysers.has(key)) {
      const oldEntry = streamAnalysers.get(key);
      try { oldEntry.source?.disconnect(); } catch (_e) {}
      streamAnalysers.delete(key);
    }
    const audioOnlyStream = new MediaStream(audioTracks);
    const source = ctx.createMediaStreamSource(audioOnlyStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.72;
    source.connect(analyser);
    const dataArray = new Uint8Array(analyser.frequencyBinCount);
    streamAnalysers.set(key, { analyser, dataArray, source });
    ensureVisualizerLoop();
  } catch (_err) {}
}

function ensureVisualizerLoop() {
  if (visualizerInterval) return;
  visualizerInterval = setInterval(() => {
    if (!roomContext.streamId) { stopVisualizerLoop(); return; }
    const hostRing = document.getElementById('podcast-host-ring');
    if (hostRing) applySpeakingVisual(hostRing, roomContext.hostMicMuted ? 0 : measureAnalyserLevel('host'));
    document.querySelectorAll('[data-podcast-speaker-ring]').forEach((ringEl) => {
      const spEmail = ringEl.getAttribute('data-podcast-speaker-ring') || '';
      const isMuted = ringEl.getAttribute('data-is-muted') === '1';
      applySpeakingVisual(ringEl, isMuted ? 0 : measureAnalyserLevel(spEmail));
    });
  }, 100);
}

function measureAnalyserLevel(key) {
  const entry = streamAnalysers.get(key);
  if (!entry) return 0;
  try {
    entry.analyser.getByteFrequencyData(entry.dataArray);
    let sum = 0;
    for (let i = 0; i < entry.dataArray.length; i += 1) sum += entry.dataArray[i];
    const avg = sum / Math.max(1, entry.dataArray.length);
    return Math.min(1, Math.max(0, (avg - 8) / 72));
  } catch (_e) { return 0; }
}

function applySpeakingVisual(el, level) {
  if (!el) return;
  el.style.setProperty('--podcast-audio-level', level.toFixed(2));
  if (level > 0.08) el.classList.add('is-speaking');
  else el.classList.remove('is-speaking');
}

function stopVisualizerLoop() {
  if (visualizerInterval) { clearInterval(visualizerInterval); visualizerInterval = null; }
  streamAnalysers.forEach((entry) => { try { entry.source?.disconnect(); } catch (_e) {} });
  streamAnalysers.clear();
}

async function prefetchSpeakerAvatars(emails) {
  const unique = [...new Set((emails || []).map((e) => String(e || '').trim().toLowerCase()).filter((e) => e && !avatarCache.has(e)))];
  if (unique.length === 0 || !canUseNetwork()) return;
  try {
    const { data } = await _supabase.from('users').select('email, full_name, username, avatar_url').in('email', unique);
    if (Array.isArray(data)) {
      data.forEach((u) => {
        if (!u?.email) return;
        const key = String(u.email).trim().toLowerCase();
        avatarCache.set(key, { name: u.full_name || u.username || key.split('@')[0], avatar: u.avatar_url || getDefaultAvatar(key) });
      });
    }
  } catch (_e) {}
}

function getProfileMeta(email) {
  const key = String(email || '').trim().toLowerCase();
  const cached = avatarCache.get(key);
  return { name: cached?.name || (key ? key.split('@')[0] : 'Campus'), avatar: cached?.avatar || getDefaultAvatar(key) };
}

async function loadPodcastSpeakers() {
  if (!roomContext.streamId || !canUseNetwork()) return;
  try {
    const { data, error } = await _supabase.from('live_podcast_speakers').select('*').eq('stream_id', String(roomContext.streamId)).order('created_at', { ascending: true });
    if (!error && Array.isArray(data)) {
      speakersList = data;
      const allEmails = [roomContext.hostEmail, ...speakersList.map((s) => s.speaker_email)].filter(Boolean);
      await prefetchSpeakerAvatars(allEmails);
      await syncMyCoSpeakerAudioState();
      renderPodcastStage();
    }
  } catch (_e) {}
}

function subscribeToPodcastSpeakers() {
  if (speakersChannel) { try { _supabase.removeChannel(speakersChannel); } catch (_e) {} speakersChannel = null; }
  if (!roomContext.streamId || !canUseNetwork()) return;
  try {
    speakersChannel = _supabase
      .channel(`live-podcast-speakers-${roomContext.streamId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_podcast_speakers', filter: `stream_id=eq.${roomContext.streamId}` }, () => loadPodcastSpeakers())
      .subscribe();
  } catch (_e) {}
  if (speakersPollInterval) clearInterval(speakersPollInterval);
  speakersPollInterval = setInterval(() => { if (roomContext.streamId && canUseNetwork()) loadPodcastSpeakers(); }, 5000);
}

function upsertLocalSpeakerFallback(entry) {
  const emailKey = String(entry.speaker_email || '').trim().toLowerCase();
  if (!emailKey) return;
  const idx = speakersList.findIndex((item) => String(item.speaker_email || '').trim().toLowerCase() === emailKey);
  if (idx >= 0) speakersList[idx] = { ...speakersList[idx], ...entry };
  else speakersList.push(entry);
}

function broadcastSpeakerSync(action, extra = {}) {
  if (typeof roomContext.onSendSignal === 'function') {
    roomContext.onSendSignal({ type: 'podcast-speaker-sync', streamId: String(roomContext.streamId), action, speakers: speakersList, ...extra });
  }
}

export async function togglePodcastHandRaise() {
  notifyActivity();
  if (!roomContext.streamId || !state.currentUserEmail) { alert(pt('podcastLoginRequired', 'Bitte logge dich ein, um dich im Podcast-Raum zu melden.')); return; }
  if (roomContext.isHost) return;
  const myEmail = String(state.currentUserEmail).trim().toLowerCase();
  const existing = speakersList.find((s) => String(s.speaker_email || '').trim().toLowerCase() === myEmail);

  if (existing && existing.status === 'requested') {
    speakersList = speakersList.filter((s) => String(s.speaker_email || '').trim().toLowerCase() !== myEmail);
    renderPodcastStage();
    broadcastSpeakerSync('withdraw', { speakerEmail: myEmail });
    if (canUseNetwork()) {
      try { await _supabase.from('live_podcast_speakers').delete().eq('stream_id', String(roomContext.streamId)).eq('speaker_email', myEmail); } catch (_e) {}
    }
    return;
  }

  if (!canUseNetwork()) { renderOfflineBanner(true); alert(pt('podcastOfflineErr', 'Offline – Wortmeldung erfordert eine Internetverbindung.')); return; }
  const nowIso = new Date().toISOString();
  const record = { stream_id: String(roomContext.streamId), host_email: String(roomContext.hostEmail || '').toLowerCase(), speaker_email: myEmail, role: 'speaker', status: 'requested', is_muted: false, updated_at: nowIso };
  upsertLocalSpeakerFallback({ ...record, created_at: nowIso });
  await prefetchSpeakerAvatars([myEmail]);
  renderPodcastStage();
  broadcastSpeakerSync('request', { speakerEmail: myEmail, record });
  try {
    const { error } = await _supabase.from('live_podcast_speakers').upsert([record], { onConflict: 'stream_id,speaker_email' });
    if (error && isNetworkError(error)) renderOfflineBanner(true);
  } catch (_e) {}
}

export async function approvePodcastSpeaker(speakerEmail) {
  notifyActivity();
  const targetEmail = String(speakerEmail || '').trim().toLowerCase();
  if (!targetEmail || (!roomContext.isHost && !roomContext.canModerate)) return;
  const nowIso = new Date().toISOString();
  const record = { stream_id: String(roomContext.streamId), host_email: String(roomContext.hostEmail || '').toLowerCase(), speaker_email: targetEmail, role: 'speaker', status: 'on_stage', is_muted: false, updated_at: nowIso };
  upsertLocalSpeakerFallback(record);
  renderPodcastStage();
  broadcastSpeakerSync('approve', { speakerEmail: targetEmail });
  if (canUseNetwork()) {
    try { await _supabase.from('live_podcast_speakers').upsert([record], { onConflict: 'stream_id,speaker_email' }); } catch (_e) {}
  }
}

export async function togglePodcastSpeakerMute(speakerEmail) {
  notifyActivity();
  const targetEmail = String(speakerEmail || '').trim().toLowerCase();
  if (!targetEmail || (!roomContext.isHost && !roomContext.canModerate)) return;
  const existing = speakersList.find((s) => String(s.speaker_email || '').trim().toLowerCase() === targetEmail);
  if (!existing) return;
  const nextMuted = !Boolean(existing.is_muted);
  const nextStatus = nextMuted ? 'muted' : 'on_stage';
  upsertLocalSpeakerFallback({ ...existing, status: nextStatus, is_muted: nextMuted, updated_at: new Date().toISOString() });
  renderPodcastStage();
  broadcastSpeakerSync('mute-toggle', { speakerEmail: targetEmail, isMuted: nextMuted });
  if (canUseNetwork()) {
    try { await _supabase.from('live_podcast_speakers').update({ status: nextStatus, is_muted: nextMuted, updated_at: new Date().toISOString() }).eq('stream_id', String(roomContext.streamId)).eq('speaker_email', targetEmail); } catch (_e) {}
  }
}

export async function removePodcastSpeaker(speakerEmail) {
  notifyActivity();
  const targetEmail = String(speakerEmail || '').trim().toLowerCase();
  if (!targetEmail) return;
  const isSelf = state.currentUserEmail && state.currentUserEmail.toLowerCase() === targetEmail;
  if (!isSelf && !roomContext.isHost && !roomContext.canModerate) return;
  speakersList = speakersList.filter((s) => String(s.speaker_email || '').trim().toLowerCase() !== targetEmail);
  if (isSelf) await stopCoSpeakerBroadcast();
  renderPodcastStage();
  broadcastSpeakerSync('remove', { speakerEmail: targetEmail });
  if (canUseNetwork()) {
    try { await _supabase.from('live_podcast_speakers').delete().eq('stream_id', String(roomContext.streamId)).eq('speaker_email', targetEmail); } catch (_e) {}
  }
}

export async function leavePodcastStage() {
  if (!state.currentUserEmail) return;
  await removePodcastSpeaker(state.currentUserEmail);
}

export async function togglePodcastSelfMic() {
  notifyActivity();
  if (!coSpeakerLocalStream || !state.currentUserEmail) return;
  isCoSpeakerSelfMuted = !isCoSpeakerSelfMuted;
  coSpeakerLocalStream.getAudioTracks().forEach((t) => { t.enabled = !isCoSpeakerSelfMuted; });
  const myEmail = String(state.currentUserEmail).trim().toLowerCase();
  const existing = speakersList.find((s) => String(s.speaker_email || '').trim().toLowerCase() === myEmail);
  if (existing) upsertLocalSpeakerFallback({ ...existing, is_muted: isCoSpeakerSelfMuted, status: isCoSpeakerSelfMuted ? 'muted' : 'on_stage' });
  renderPodcastStage();
  broadcastSpeakerSync('self-mute', { speakerEmail: myEmail, isMuted: isCoSpeakerSelfMuted });
  if (canUseNetwork()) {
    try { await _supabase.from('live_podcast_speakers').update({ is_muted: isCoSpeakerSelfMuted, status: isCoSpeakerSelfMuted ? 'muted' : 'on_stage', updated_at: new Date().toISOString() }).eq('stream_id', String(roomContext.streamId)).eq('speaker_email', myEmail); } catch (_e) {}
  }
}

async function syncMyCoSpeakerAudioState() {
  if (roomContext.isHost || !state.currentUserEmail) return;
  const myEmail = String(state.currentUserEmail).trim().toLowerCase();
  const me = speakersList.find((s) => String(s.speaker_email || '').trim().toLowerCase() === myEmail);
  const shouldBroadcast = Boolean(me && (me.status === 'on_stage' || me.status === 'muted'));
  if (shouldBroadcast && !isOnStageAsSpeaker) {
    await startCoSpeakerBroadcast(Boolean(me.is_muted));
  } else if (!shouldBroadcast && isOnStageAsSpeaker) {
    await stopCoSpeakerBroadcast();
  } else if (shouldBroadcast && coSpeakerLocalStream) {
    const forcedMute = Boolean(me?.is_muted);
    isCoSpeakerSelfMuted = forcedMute;
    coSpeakerLocalStream.getAudioTracks().forEach((t) => { t.enabled = !forcedMute; });
  }
}

async function startCoSpeakerBroadcast(startMuted = false) {
  if (isOnStageAsSpeaker || !navigator.mediaDevices?.getUserMedia) return;
  try {
    coSpeakerLocalStream = await navigator.mediaDevices.getUserMedia({ video: false, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    isOnStageAsSpeaker = true;
    isCoSpeakerSelfMuted = Boolean(startMuted);
    coSpeakerLocalStream.getAudioTracks().forEach((t) => { t.enabled = !isCoSpeakerSelfMuted; });
    const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
    if (myEmail) attachPodcastAudioAnalyser(myEmail, coSpeakerLocalStream);
    if (typeof roomContext.onSendSignal === 'function') roomContext.onSendSignal({ type: 'podcast-cospeaker-ready', from: roomContext.myPeerId, speakerEmail: myEmail });
    renderPodcastStage();
  } catch (err) {
    console.warn('Co-Sprecher Mikrofon-Fehler:', err);
    alert(pt('podcastMicBlocked', 'Mikrofon-Zugriff wurde blockiert. Bitte erlaube das Mikrofon, um auf der Bühne zu sprechen.'));
  }
}

async function stopCoSpeakerBroadcast() {
  isOnStageAsSpeaker = false;
  isCoSpeakerSelfMuted = false;
  if (typeof roomContext.onSendSignal === 'function' && roomContext.myPeerId) {
    roomContext.onSendSignal({ type: 'podcast-cospeaker-left', from: roomContext.myPeerId, speakerEmail: String(state.currentUserEmail || '').toLowerCase() });
  }
  Array.from(coSpeakerOutgoingPeers.values()).forEach((pc) => { try { pc.close(); } catch (_e) {} });
  coSpeakerOutgoingPeers.clear();
  coSpeakerOutgoingPendingIce.clear();
  if (coSpeakerLocalStream) { coSpeakerLocalStream.getTracks().forEach((t) => t.stop()); coSpeakerLocalStream = null; }
}

async function createCoSpeakerOfferForListener(listenerPeerId) {
  if (!listenerPeerId || !coSpeakerLocalStream || typeof RTCPeerConnection === 'undefined') return;
  const oldPc = coSpeakerOutgoingPeers.get(listenerPeerId);
  if (oldPc) { try { oldPc.close(); } catch (_e) {} }
  const pc = new RTCPeerConnection({ iceServers: WEBRTC_ICE_SERVERS });
  coSpeakerOutgoingPeers.set(listenerPeerId, pc);
  coSpeakerOutgoingPendingIce.set(listenerPeerId, []);
  coSpeakerLocalStream.getTracks().forEach((track) => pc.addTrack(track, coSpeakerLocalStream));
  pc.onicecandidate = (event) => {
    if (event.candidate && typeof roomContext.onSendSignal === 'function') {
      roomContext.onSendSignal({ type: 'podcast-cospeaker-ice', to: listenerPeerId, from: roomContext.myPeerId, candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate });
    }
  };
  try {
    const offer = await pc.createOffer({ offerToReceiveAudio: false, offerToReceiveVideo: false });
    await pc.setLocalDescription(offer);
    if (typeof roomContext.onSendSignal === 'function') {
      roomContext.onSendSignal({ type: 'podcast-cospeaker-offer', to: listenerPeerId, from: roomContext.myPeerId, speakerEmail: String(state.currentUserEmail || '').toLowerCase(), sdp: pc.localDescription });
    }
  } catch (_err) {
    try { pc.close(); } catch (_e) {}
    coSpeakerOutgoingPeers.delete(listenerPeerId);
  }
}

function closeIncomingCoSpeakerPeer(speakerPeerId) {
  const pc = coSpeakerIncomingPeers.get(speakerPeerId);
  if (pc) { try { pc.close(); } catch (_e) {} coSpeakerIncomingPeers.delete(speakerPeerId); }
  coSpeakerIncomingPendingIce.delete(speakerPeerId);
  const audioEl = coSpeakerAudioElements.get(speakerPeerId);
  if (audioEl) {
    try { audioEl.pause(); audioEl.srcObject = null; audioEl.remove(); } catch (_e) {}
    coSpeakerAudioElements.delete(speakerPeerId);
  }
}

export async function handlePodcastSignal(payload) {
  if (!payload || !roomContext.streamId) return false;
  if (payload.type === 'podcast-speaker-sync') {
    if (Array.isArray(payload.speakers)) {
      speakersList = payload.speakers;
      await prefetchSpeakerAvatars(speakersList.map((s) => s.speaker_email).filter(Boolean));
      await syncMyCoSpeakerAudioState();
      renderPodcastStage();
    } else await loadPodcastSpeakers();
    return true;
  }
  if (payload.type === 'podcast-cospeaker-ready' && payload.from && payload.from !== roomContext.myPeerId) {
    if (typeof roomContext.onSendSignal === 'function') roomContext.onSendSignal({ type: 'podcast-listener-want-cospeaker', to: payload.from, from: roomContext.myPeerId });
    return true;
  }
  if (payload.type === 'podcast-listener-want-cospeaker' && payload.from && isOnStageAsSpeaker) {
    await createCoSpeakerOfferForListener(payload.from);
    return true;
  }
  if (payload.type === 'podcast-cospeaker-offer' && payload.from && payload.sdp) {
    if (typeof RTCPeerConnection === 'undefined') return true;
    closeIncomingCoSpeakerPeer(payload.from);
    const pc = new RTCPeerConnection({ iceServers: WEBRTC_ICE_SERVERS });
    coSpeakerIncomingPeers.set(payload.from, pc);
    coSpeakerIncomingPendingIce.set(payload.from, []);
    pc.ontrack = (event) => {
      const remoteAudioStream = (event.streams && event.streams[0]) || new MediaStream([event.track]);
      let audioEl = coSpeakerAudioElements.get(payload.from);
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.autoplay = true; audioEl.playsInline = true; audioEl.style.display = 'none';
        document.body.appendChild(audioEl);
        coSpeakerAudioElements.set(payload.from, audioEl);
      }
      audioEl.srcObject = remoteAudioStream;
      audioEl.muted = Boolean(state.isStreamMuted);
      audioEl.play().catch(() => {});
      if (payload.speakerEmail) attachPodcastAudioAnalyser(String(payload.speakerEmail).toLowerCase(), remoteAudioStream);
    };
    pc.onicecandidate = (event) => {
      if (event.candidate && typeof roomContext.onSendSignal === 'function') {
        roomContext.onSendSignal({ type: 'podcast-cospeaker-ice', to: payload.from, from: roomContext.myPeerId, candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate });
      }
    };
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      const pending = coSpeakerIncomingPendingIce.get(payload.from) || [];
      while (pending.length > 0) { const c = pending.shift(); try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_e) {} }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      if (typeof roomContext.onSendSignal === 'function') {
        roomContext.onSendSignal({ type: 'podcast-cospeaker-answer', to: payload.from, from: roomContext.myPeerId, sdp: pc.localDescription });
      }
    } catch (_err) { closeIncomingCoSpeakerPeer(payload.from); }
    return true;
  }
  if (payload.type === 'podcast-cospeaker-answer' && payload.from && payload.sdp) {
    const pc = coSpeakerOutgoingPeers.get(payload.from);
    if (pc) {
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        const pending = coSpeakerOutgoingPendingIce.get(payload.from) || [];
        while (pending.length > 0) { const c = pending.shift(); try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_e) {} }
      } catch (_e) {}
    }
    return true;
  }
  if (payload.type === 'podcast-cospeaker-ice' && payload.from && payload.candidate) {
    const outPc = coSpeakerOutgoingPeers.get(payload.from);
    if (outPc) {
      if (outPc.remoteDescription) { try { await outPc.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch (_e) {} }
      else { const q = coSpeakerOutgoingPendingIce.get(payload.from) || []; q.push(payload.candidate); coSpeakerOutgoingPendingIce.set(payload.from, q); }
      return true;
    }
    const inPc = coSpeakerIncomingPeers.get(payload.from);
    if (inPc) {
      if (inPc.remoteDescription) { try { await inPc.addIceCandidate(new RTCIceCandidate(payload.candidate)); } catch (_e) {} }
      else { const q = coSpeakerIncomingPendingIce.get(payload.from) || []; q.push(payload.candidate); coSpeakerIncomingPendingIce.set(payload.from, q); }
      return true;
    }
    return true;
  }
  if (payload.type === 'podcast-cospeaker-left' && payload.from) {
    closeIncomingCoSpeakerPeer(payload.from);
    return true;
  }
  return false;
}

export function setPodcastHostMicState(isMuted) {
  roomContext.hostMicMuted = Boolean(isMuted);
  renderPodcastStage();
}

export function setPodcastRemoteStream(mediaStream) {
  if (!roomContext.streamId || !mediaStream) return;
  attachPodcastAudioAnalyser('host', mediaStream);
}

export function syncPodcastMuteForAllElements(muted) {
  coSpeakerAudioElements.forEach((audioEl) => {
    audioEl.muted = Boolean(muted);
    if (!muted) audioEl.play().catch(() => {});
  });
}

export function updatePodcastModerationPermission(canMod) {
  roomContext.canModerate = Boolean(canMod);
  renderPodcastStage();
}

function renderPodcastStage() {
  const stageRoot = document.getElementById('podcast-stage-root');
  if (!stageRoot) return;
  const hostMeta = getProfileMeta(roomContext.hostEmail);
  const onStageSpeakers = speakersList.filter((s) => s.status === 'on_stage' || s.status === 'muted');
  const requestedSpeakers = speakersList.filter((s) => s.status === 'requested');
  const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
  const myEntry = speakersList.find((s) => String(s.speaker_email || '').trim().toLowerCase() === myEmail);
  const iRequested = Boolean(myEntry && myEntry.status === 'requested');
  const iAmOnStage = Boolean(myEntry && (myEntry.status === 'on_stage' || myEntry.status === 'muted'));
  const topicText = roomContext.podcastTopic || roomContext.title || 'Campus Podcast-Talk';
  const canManageStage = roomContext.isHost || roomContext.canModerate;

  const hostCardHtml = `
    <div class="podcast-speaker-card is-host">
      <div class="podcast-avatar-ring ${roomContext.hostMicMuted ? 'is-muted' : ''}" id="podcast-host-ring">
        <img src="${escapeAttr(hostMeta.avatar)}" alt="${escapeAttr(hostMeta.name)}" class="podcast-avatar-img">
        <span class="podcast-mic-pill ${roomContext.hostMicMuted ? 'is-muted' : ''}">${roomContext.hostMicMuted ? '🔇' : '🎙️'}</span>
      </div>
      <div class="podcast-speaker-name">${escapeHtml(hostMeta.name)}</div>
      <span class="podcast-role-badge is-host">${escapeHtml(pt('podcastHostRole', 'Host'))}</span>
    </div>`;

  const coSpeakersHtml = onStageSpeakers.map((sp) => {
    const spEmail = String(sp.speaker_email || '').trim().toLowerCase();
    const meta = getProfileMeta(spEmail);
    const isMuted = Boolean(sp.is_muted || sp.status === 'muted');
    const isMe = myEmail && spEmail === myEmail;
    return `
      <div class="podcast-speaker-card">
        <div class="podcast-avatar-ring ${isMuted ? 'is-muted' : ''}" data-podcast-speaker-ring="${escapeAttr(spEmail)}" data-is-muted="${isMuted ? '1' : '0'}">
          <img src="${escapeAttr(meta.avatar)}" alt="${escapeAttr(meta.name)}" class="podcast-avatar-img">
          <span class="podcast-mic-pill ${isMuted ? 'is-muted' : ''}">${isMuted ? '🔇' : '🎤'}</span>
        </div>
        <div class="podcast-speaker-name">${escapeHtml(meta.name)}${isMe ? ' (Du)' : ''}</div>
        <span class="podcast-role-badge">${escapeHtml(pt('podcastSpeakerRole', 'Sprecher:in'))}</span>
        ${canManageStage ? `
          <div class="podcast-speaker-admin-btns">
            <button type="button" class="podcast-mini-btn" onclick="event.stopPropagation(); togglePodcastSpeakerMute('${escapeAttr(spEmail)}')" title="${escapeAttr(isMuted ? 'Stummschaltung aufheben' : 'Stummschalten')}">${isMuted ? '🔊' : '🔇'}</button>
            <button type="button" class="podcast-mini-btn is-danger" onclick="event.stopPropagation(); removePodcastSpeaker('${escapeAttr(spEmail)}')" title="Von der Bühne nehmen">🔽</button>
          </div>` : ''}
      </div>`;
  }).join('');

  const requestsHtml = (canManageStage && requestedSpeakers.length > 0) ? `
    <div class="podcast-requests-panel" role="region" aria-label="${escapeAttr(pt('podcastRequestsTitle', 'Wortmeldungen'))}">
      <div class="podcast-requests-title">✋ ${escapeHtml(pt('podcastRequestsTitle', 'Wortmeldungen'))} (${requestedSpeakers.length})</div>
      <div class="podcast-requests-list">
        ${requestedSpeakers.map((req) => {
          const reqEmail = String(req.speaker_email || '').trim().toLowerCase();
          const meta = getProfileMeta(reqEmail);
          return `
            <div class="podcast-request-row">
              <div class="podcast-request-user">
                <img src="${escapeAttr(meta.avatar)}" alt="${escapeAttr(meta.name)}" class="podcast-request-avatar">
                <span>${escapeHtml(meta.name)}</span>
              </div>
              <div class="podcast-request-actions">
                <button type="button" class="podcast-accept-btn" onclick="event.stopPropagation(); approvePodcastSpeaker('${escapeAttr(reqEmail)}')">🎙️ ${escapeHtml(pt('podcastInviteStageBtn', 'Auf Bühne'))}</button>
                <button type="button" class="podcast-decline-btn" onclick="event.stopPropagation(); removePodcastSpeaker('${escapeAttr(reqEmail)}')" aria-label="Ablehnen">✕</button>
              </div>
            </div>`;
        }).join('')}
      </div>
    </div>` : '';

  let actionBarHtml = '';
  if (roomContext.isHost) {
    actionBarHtml = `
      <div class="podcast-controls-bar">
        <button type="button" id="host-mic-toggle-btn" class="podcast-control-btn ${roomContext.hostMicMuted ? 'is-muted' : ''}" onclick="event.stopPropagation(); toggleHostMicrophone()">
          ${roomContext.hostMicMuted ? '🔇 Mikro aus' : '🎤 Mikro an'}
        </button>
        <span class="podcast-stage-count">🎙️ ${1 + onStageSpeakers.length} auf der Bühne</span>
      </div>`;
  } else if (iAmOnStage) {
    const myMuted = Boolean(myEntry?.is_muted || isCoSpeakerSelfMuted);
    actionBarHtml = `
      <div class="podcast-controls-bar">
        <button type="button" class="podcast-control-btn ${myMuted ? 'is-muted' : ''}" onclick="event.stopPropagation(); togglePodcastSelfMic()">
          ${myMuted ? `🔇 ${escapeHtml(pt('podcastMicOff', 'Mein Mikro aus'))}` : `🎤 ${escapeHtml(pt('podcastMicOn', 'Mein Mikro an'))}`}
        </button>
        <button type="button" class="podcast-control-btn is-leave" onclick="event.stopPropagation(); leavePodcastStage()">
          🔽 ${escapeHtml(pt('podcastLeaveStageBtn', 'Bühne verlassen'))}
        </button>
      </div>`;
  } else {
    actionBarHtml = `
      <div class="podcast-controls-bar">
        <button type="button" class="podcast-hand-btn ${iRequested ? 'is-active' : ''}" aria-pressed="${iRequested}" onclick="event.stopPropagation(); togglePodcastHandRaise()">
          ${iRequested ? `✋ ${escapeHtml(pt('podcastHandLowerBtn', 'Wortmeldung zurückziehen'))}` : `✋ ${escapeHtml(pt('podcastHandRaiseBtn', 'Hand heben & mitsprechen'))}`}
        </button>
      </div>`;
  }

  stageRoot.innerHTML = `
    <div class="podcast-stage-bg">
      <div class="podcast-stage-header-info">
        <span class="podcast-audio-pill">🎙️ ${escapeHtml(pt('podcastAudioOnlyBadge', 'AUDIO-PODCAST • NUR TON'))}</span>
        <h3 class="podcast-topic-title">${escapeHtml(topicText)}</h3>
        <div class="podcast-meta-line">${escapeHtml(roomContext.category || '🎙️ Podcast')} • 📍 ${escapeHtml(roomContext.location || 'Campus')}</div>
      </div>
      <div class="podcast-stage-grid" role="list" aria-label="Podcast-Sprecher">
        ${hostCardHtml}
        ${coSpeakersHtml}
      </div>
      ${requestsHtml}
      ${actionBarHtml}
    </div>`;
}

export async function initPodcastRoomStage(options = {}) {
  cleanupPodcastRoom();
  roomContext = {
    streamId: options.streamId ? String(options.streamId) : null,
    hostEmail: String(options.hostEmail || '').trim().toLowerCase(),
    title: options.title || '',
    category: options.category || '',
    location: options.location || '',
    podcastTopic: options.podcastTopic || '',
    isHost: Boolean(options.isHost),
    canModerate: Boolean(options.canModerate),
    hostMicMuted: Boolean(options.hostMicMuted),
    myPeerId: options.myPeerId || '',
    onSendSignal: options.onSendSignal || null,
    onUserActivity: options.onUserActivity || null,
    onToggleHostMic: options.onToggleHostMic || null
  };
  speakersList = [];
  if (options.localStream && roomContext.isHost) attachPodcastAudioAnalyser('host', options.localStream);
  if (options.remoteStream && !roomContext.isHost) attachPodcastAudioAnalyser('host', options.remoteStream);
  await prefetchSpeakerAvatars([roomContext.hostEmail, state.currentUserEmail].filter(Boolean));
  renderPodcastStage();
  await loadPodcastSpeakers();
  subscribeToPodcastSpeakers();
}

export function cleanupPodcastRoom() {
  stopVisualizerLoop();
  if (speakersChannel) { try { _supabase.removeChannel(speakersChannel); } catch (_e) {} speakersChannel = null; }
  if (speakersPollInterval) { clearInterval(speakersPollInterval); speakersPollInterval = null; }
  Array.from(coSpeakerOutgoingPeers.values()).forEach((pc) => { try { pc.close(); } catch (_e) {} });
  coSpeakerOutgoingPeers.clear();
  coSpeakerOutgoingPendingIce.clear();
  Array.from(coSpeakerIncomingPeers.keys()).forEach((peerId) => closeIncomingCoSpeakerPeer(peerId));
  coSpeakerIncomingPeers.clear();
  coSpeakerIncomingPendingIce.clear();
  if (coSpeakerLocalStream) { coSpeakerLocalStream.getTracks().forEach((t) => t.stop()); coSpeakerLocalStream = null; }
  isOnStageAsSpeaker = false;
  isCoSpeakerSelfMuted = false;
  speakersList = [];
  roomContext.streamId = null;
}

window.togglePodcastHandRaise = togglePodcastHandRaise;
window.togglePodcastSelfMic = togglePodcastSelfMic;
window.leavePodcastStage = leavePodcastStage;
window.approvePodcastSpeaker = approvePodcastSpeaker;
window.togglePodcastSpeakerMute = togglePodcastSpeakerMute;
window.removePodcastSpeaker = removePodcastSpeaker;