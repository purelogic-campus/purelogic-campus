// js/features/polls.js - Umfragen-Feature beim Beitrag-Erstellen (Punkt 33 • PURE LOGIC)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';

const LOCAL_POLLS_KEY = 'pure_logic_campus_polls_v1';
const LOCAL_VOTES_KEY = 'pure_logic_campus_poll_votes_v1';

const DEFAULT_SAMPLE_POLLS = [
  {
    id: 'poll-default-1',
    context_type: 'post',
    target_id: 'feed-general',
    question: 'Wo starten wir heute die Lernsession vor den Prüfungen?',
    options: [
      { id: 'opt-1', text: 'Hauptbibliothek / Lesesaal' },
      { id: 'opt-2', text: 'Campus-Café mit Kaffee' },
      { id: 'opt-3', text: 'Online / Discord Lerngruppe' }
    ],
    creator_email: 'office@pure-logic.at',
    created_at: new Date(Date.now() - 7200000).toISOString()
  },
  {
    id: 'poll-default-2',
    context_type: 'story',
    target_id: 'story-general',
    question: 'Story-Check: Welches Thema soll im nächsten Campus-Reel kommen?',
    options: [
      { id: 'opt-a', text: 'Survival-Tipps für Erstsemestrige' },
      { id: 'opt-b', text: 'Günstige Mensa- & Spot-Geheimtipps' },
      { id: 'opt-c', text: 'Lern-Hacks & Zeitplan-Routinen' }
    ],
    creator_email: 'office@pure-logic.at',
    created_at: new Date(Date.now() - 3600000).toISOString()
  }
];

let pollsCache = [];
let votesMap = {};
let activeCreateContext = 'post';
let activeCreateTargetId = 'feed-general';
let pollRealtimeChannel = null;

function canUseNetwork() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function getCurrentEmail() {
  return (state?.currentUserEmail || '').trim().toLowerCase();
}

function getLocalPolls() {
  try {
    const raw = localStorage.getItem(LOCAL_POLLS_KEY);
    if (!raw) {
      localStorage.setItem(LOCAL_POLLS_KEY, JSON.stringify(DEFAULT_SAMPLE_POLLS));
      return [...DEFAULT_SAMPLE_POLLS];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...DEFAULT_SAMPLE_POLLS];
  } catch (_e) {
    return [...DEFAULT_SAMPLE_POLLS];
  }
}

function saveLocalPolls(polls) {
  try {
    localStorage.setItem(LOCAL_POLLS_KEY, JSON.stringify(polls));
  } catch (_e) {}
}

function getLocalVotes() {
  try {
    const raw = localStorage.getItem(LOCAL_VOTES_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_e) {
    return {};
  }
}

function saveLocalVotes(map) {
  try {
    localStorage.setItem(LOCAL_VOTES_KEY, JSON.stringify(map));
  } catch (_e) {}
}

function removeUnwantedFloatingButtons() {
  document.getElementById('pl-floating-group-chats-btn')?.remove();
}

function removeTabPollBoxes() {
  document.getElementById('campus-story-polls-box')?.remove();
  document.getElementById('campus-post-polls-box')?.remove();
}

export function injectNewPostPollOption() {
  if (typeof document === 'undefined' || !document.body) return;
  const uploadModal = document.getElementById('media-upload-modal');
  if (!uploadModal) return;
  if (document.getElementById('new-post-poll-section')) return;

  const captionInput = document.getElementById('media-caption-input');
  const anchor = captionInput ? captionInput.parentElement : uploadModal.querySelector('.container-box');
  if (!anchor) return;

  const section = document.createElement('div');
  section.id = 'new-post-poll-section';
  section.style.cssText = 'margin-bottom: 14px; padding: 10px 12px; border-radius: 12px; background: rgba(99, 102, 241, 0.08); border: 1px solid rgba(129, 140, 248, 0.3);';

  section.innerHTML = `
    <label style="display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 800; color: var(--text); cursor: pointer; margin: 0;">
      <input type="checkbox" id="new-post-poll-enabled" onchange="window.toggleNewPostPollBuilder(this.checked)" style="width: 15px; height: 15px; cursor: pointer;">
      <span>📊 Umfrage zu diesem Beitrag / Story hinzufügen</span>
    </label>

    <div id="new-post-poll-builder" class="hidden" style="margin-top: 10px; display: flex; flex-direction: column; gap: 6px;">
      <select id="new-post-poll-context" style="margin: 0; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 11px;">
        <option value="post">📝 Im Beitrag / Feed anzeigen</option>
        <option value="story">⚡ In Stories anzeigen</option>
      </select>
      <input type="text" id="new-post-poll-question" placeholder="Umfragefrage eingeben *" style="margin: 0; padding: 8px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 11px;">
      <input type="text" id="new-post-poll-opt-1" placeholder="Antwortoption 1 *" style="margin: 0; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 11px;">
      <input type="text" id="new-post-poll-opt-2" placeholder="Antwortoption 2 *" style="margin: 0; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 11px;">
      <input type="text" id="new-post-poll-opt-3" placeholder="Antwortoption 3 (optional)" style="margin: 0; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 11px;">
      <input type="text" id="new-post-poll-opt-4" placeholder="Antwortoption 4 (optional)" style="margin: 0; padding: 7px 10px; border-radius: 9px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 11px;">
    </div>
  `;

  if (captionInput && captionInput.nextElementSibling) anchor.insertBefore(section, captionInput.nextElementSibling);
  else anchor.appendChild(section);
}

export function toggleNewPostPollBuilder(forceState = null) {
  const checkbox = document.getElementById('new-post-poll-enabled');
  const builder = document.getElementById('new-post-poll-builder');
  if (!checkbox || !builder) return;

  const enabled = typeof forceState === 'boolean' ? forceState : checkbox.checked;
  checkbox.checked = enabled;

  if (enabled) {
    builder.classList.remove('hidden');
    document.getElementById('new-post-poll-question')?.focus();
  } else {
    builder.classList.add('hidden');
  }
}

export function resetNewPostPollForm() {
  const checkbox = document.getElementById('new-post-poll-enabled');
  const builder = document.getElementById('new-post-poll-builder');
  if (checkbox) checkbox.checked = false;
  if (builder) builder.classList.add('hidden');
  ['new-post-poll-question', 'new-post-poll-opt-1', 'new-post-poll-opt-2', 'new-post-poll-opt-3', 'new-post-poll-opt-4'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
}

async function createPollRecord({ contextType, targetId, question, rawOptions }) {
  const myEmail = getCurrentEmail();
  if (!myEmail) {
    alert('Bitte logge dich zuerst ein, um eine Umfrage zu erstellen.');
    return null;
  }

  const cleanQuestion = String(question || '').trim();
  const optionsList = (Array.isArray(rawOptions) ? rawOptions : []).map((t) => String(t || '').trim()).filter(Boolean);

  if (!cleanQuestion) { alert('Bitte gib eine Umfragefrage ein.'); return null; }
  if (optionsList.length < 2) { alert('Bitte gib mindestens zwei Antwortoptionen an.'); return null; }
  if (!validateInputOrAlert(cleanQuestion)) return null;
  for (const optText of optionsList) {
    if (!validateInputOrAlert(optText)) return null;
  }

  const normalizedContext = contextType === 'story' ? 'story' : 'post';
  const newPoll = {
    id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? crypto.randomUUID()
      : `poll_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    context_type: normalizedContext,
    target_id: targetId || (normalizedContext === 'story' ? 'story-general' : 'feed-general'),
    question: cleanQuestion,
    options: optionsList.map((text, idx) => ({ id: `opt_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`, text })),
    creator_email: myEmail,
    created_at: new Date().toISOString()
  };

  if (canUseNetwork()) {
    try {
      const { error } = await _supabase.from('campus_polls').insert([newPoll]);
      if (error && isNetworkError(error)) renderOfflineBanner(true);
    } catch (_e) {}
  }

  pollsCache = [newPoll, ...pollsCache];
  saveLocalPolls(pollsCache);
  renderAllPollWidgets();
  return newPoll;
}

export async function attachPollIfEnabledOnPostPublish(targetId = null) {
  injectNewPostPollOption();
  const checkbox = document.getElementById('new-post-poll-enabled');
  if (!checkbox || !checkbox.checked) return true;

  const contextType = document.getElementById('new-post-poll-context')?.value === 'story' ? 'story' : 'post';
  const question = document.getElementById('new-post-poll-question')?.value || '';
  const rawOptions = [
    document.getElementById('new-post-poll-opt-1')?.value || '',
    document.getElementById('new-post-poll-opt-2')?.value || '',
    document.getElementById('new-post-poll-opt-3')?.value || '',
    document.getElementById('new-post-poll-opt-4')?.value || ''
  ];

  const created = await createPollRecord({
    contextType,
    targetId: targetId || (contextType === 'story' ? 'story-general' : 'feed-general'),
    question,
    rawOptions
  });

  if (!created) return false;
  resetNewPostPollForm();
  return true;
}

export async function publishPostWithOptionalPoll() {
  injectNewPostPollOption();
  const pollEnabled = Boolean(document.getElementById('new-post-poll-enabled')?.checked);
  const fileInput = document.getElementById('media-file-input');
  const hasMediaFile = Boolean(fileInput && fileInput.files && fileInput.files.length > 0);

  if (!hasMediaFile && !pollEnabled) {
    if (typeof window.uploadTrimmedMedia === 'function') await window.uploadTrimmedMedia();
    else alert('Bitte wähle zuerst eine Mediendatei aus oder aktiviere eine Umfrage.');
    return false;
  }

  if (pollEnabled) {
    const pollOk = await attachPollIfEnabledOnPostPublish();
    if (!pollOk) return false;
  }

  if (hasMediaFile && typeof window.uploadTrimmedMedia === 'function') {
    await window.uploadTrimmedMedia();
  } else if (pollEnabled) {
    if (typeof window.closeMediaUploadModal === 'function') window.closeMediaUploadModal();
    else document.getElementById('media-upload-modal')?.classList.add('hidden');
    alert('Umfrage erfolgreich veröffentlicht! 📊');
  }

  return true;
}

function ensureCreatePollModal() {
  let modal = document.getElementById('campus-poll-create-modal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'campus-poll-create-modal';
  modal.className = 'hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Neue Umfrage erstellen');
  modal.style.cssText = 'position: fixed; inset: 0; z-index: 10045; background: rgba(7, 11, 20, 0.9); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 14px; box-sizing: border-box;';

  modal.innerHTML = `
    <div style="width: 100%; max-width: 460px; background: var(--card); border: 1px solid var(--cyber-border-neon); border-radius: 18px; padding: 18px; color: var(--text); box-shadow: var(--shadow-auth);">
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 12px;">
        <div>
          <h3 id="poll-modal-heading" style="margin: 0; font-size: 16px; font-weight: 900; color: var(--text);">📊 Neue Umfrage erstellen</h3>
          <div id="poll-modal-subtext" style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Für Beiträge & Stories</div>
        </div>
        <button type="button" onclick="closeCreatePollModal()" aria-label="Umfrage-Dialog schließen" style="background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text); width: 32px; height: 32px; border-radius: 10px; font-size: 18px; line-height: 1; cursor: pointer;">×</button>
      </div>

      <div style="display: flex; flex-direction: column; gap: 8px;">
        <label for="poll-context-select" style="font-size: 11px; font-weight: 700; color: var(--text-muted);">Bereich:</label>
        <select id="poll-context-select" style="padding: 9px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 12px;">
          <option value="post">📝 Beitrag / Feed</option>
          <option value="story">⚡ Story</option>
        </select>

        <label for="poll-question-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted);">Frage *</label>
        <input type="text" id="poll-question-input" placeholder="z. B. Wann passt die Lernrunde am besten?" style="padding: 9px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 12px;">

        <div id="poll-options-inputs" style="display: flex; flex-direction: column; gap: 6px; margin-top: 2px;">
          <input type="text" class="poll-option-field" placeholder="Antwortoption 1 *" style="padding: 8px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 12px;">
          <input type="text" class="poll-option-field" placeholder="Antwortoption 2 *" style="padding: 8px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 12px;">
          <input type="text" class="poll-option-field" placeholder="Antwortoption 3 (optional)" style="padding: 8px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 12px;">
          <input type="text" class="poll-option-field" placeholder="Antwortoption 4 (optional)" style="padding: 8px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 12px;">
        </div>

        <button type="button" onclick="addPollOptionInput()" style="align-self: flex-start; background: rgba(99, 102, 241, 0.16); border: 1px solid rgba(129, 140, 248, 0.35); color: var(--primary-text); font-size: 11px; font-weight: 800; padding: 6px 10px; border-radius: 8px; cursor: pointer; margin-top: 2px;">
          + Weitere Option
        </button>

        <div style="display: flex; gap: 8px; margin-top: 10px;">
          <button type="button" onclick="submitNewPoll()" style="flex: 1; background: var(--gradient-main); border: none; color: #fff; font-size: 12px; font-weight: 900; padding: 10px 14px; border-radius: 10px; cursor: pointer;">
            Umfrage veröffentlichen 📊
          </button>
          <button type="button" onclick="closeCreatePollModal()" style="background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text-muted); font-size: 12px; font-weight: 700; padding: 10px 12px; border-radius: 10px; cursor: pointer;">
            Abbrechen
          </button>
        </div>
      </div>
    </div>
  `;

  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeCreatePollModal();
  });

  document.body.appendChild(modal);
  return modal;
}

export function addPollOptionInput() {
  const container = document.getElementById('poll-options-inputs');
  if (!container) return;
  const count = container.querySelectorAll('.poll-option-field').length;
  if (count >= 6) { alert('Maximal 6 Antwortoptionen pro Umfrage möglich.'); return; }

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'poll-option-field';
  input.placeholder = `Antwortoption ${count + 1} (optional)`;
  input.style.cssText = 'padding: 8px 11px; border-radius: 10px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 12px;';
  container.appendChild(input);
  input.focus();
}

export function openCreatePollModal(contextType = 'post', targetId = null) {
  activeCreateContext = contextType === 'story' ? 'story' : 'post';
  activeCreateTargetId = targetId || (activeCreateContext === 'story' ? 'story-general' : 'feed-general');

  const modal = ensureCreatePollModal();
  modal.classList.remove('hidden');

  const contextSelect = document.getElementById('poll-context-select');
  const subtext = document.getElementById('poll-modal-subtext');
  if (contextSelect) contextSelect.value = activeCreateContext;
  if (subtext) {
    subtext.textContent = activeCreateContext === 'story'
      ? 'Wird direkt beim Beitrag / Story gespeichert'
      : 'Wird direkt beim Beitrag / Feed gespeichert';
  }

  const qInput = document.getElementById('poll-question-input');
  if (qInput) { qInput.value = ''; qInput.focus(); }
  modal.querySelectorAll('.poll-option-field').forEach((field) => { field.value = ''; });
}

export function closeCreatePollModal() {
  document.getElementById('campus-poll-create-modal')?.classList.add('hidden');
}

export async function submitNewPoll() {
  const contextSelect = document.getElementById('poll-context-select');
  const qInput = document.getElementById('poll-question-input');
  const optionInputs = Array.from(document.querySelectorAll('#campus-poll-create-modal .poll-option-field'));

  const contextType = contextSelect?.value === 'story' ? 'story' : 'post';
  const question = qInput?.value || '';
  const rawOptions = optionInputs.map((el) => el.value || '');

  const created = await createPollRecord({
    contextType,
    targetId: activeCreateTargetId || (contextType === 'story' ? 'story-general' : 'feed-general'),
    question,
    rawOptions
  });

  if (created) closeCreatePollModal();
}

export async function voteInPoll(pollId, optionId) {
  if (!pollId || !optionId) return;
  const myEmail = getCurrentEmail();
  if (!myEmail) { alert('Bitte logge dich ein, um bei Umfragen abzustimmen.'); return; }

  if (!votesMap[pollId] || typeof votesMap[pollId] !== 'object') votesMap[pollId] = {};
  votesMap[pollId][myEmail] = optionId;
  saveLocalVotes(votesMap);
  renderAllPollWidgets();

  if (canUseNetwork()) {
    try {
      const voteRow = {
        poll_id: pollId,
        voter_email: myEmail,
        option_id: optionId,
        updated_at: new Date().toISOString()
      };
      const { error } = await _supabase.from('campus_poll_votes').upsert([voteRow], { onConflict: 'poll_id,voter_email' });
      if (error && isNetworkError(error)) renderOfflineBanner(true);
    } catch (_e) {}
  }
}

export async function deletePoll(pollId) {
  if (!pollId) return;
  const myEmail = getCurrentEmail();
  const poll = pollsCache.find((p) => String(p.id) === String(pollId));
  if (!poll) return;

  if (!myEmail || String(poll.creator_email || '').toLowerCase() !== myEmail) {
    alert('Nur die Person, die diese Umfrage erstellt hat, kann sie löschen.');
    return;
  }

  pollsCache = pollsCache.filter((p) => String(p.id) !== String(pollId));
  saveLocalPolls(pollsCache);
  if (votesMap[pollId]) {
    delete votesMap[pollId];
    saveLocalVotes(votesMap);
  }
  renderAllPollWidgets();

  if (canUseNetwork()) {
    try {
      await _supabase.from('campus_polls').delete().eq('id', pollId);
    } catch (_e) {}
  }
}

export function injectPollWidgets() {
  if (typeof document === 'undefined' || !document.body) return;
  removeUnwantedFloatingButtons();
  removeTabPollBoxes();
  injectNewPostPollOption();
}

export function renderAllPollWidgets() {
  injectPollWidgets();
}

export async function loadCampusPolls() {
  pollsCache = getLocalPolls();
  votesMap = getLocalVotes();
  renderAllPollWidgets();

  if (!canUseNetwork()) return;

  try {
    const { data: pollsData, error: pollsError } = await _supabase
      .from('campus_polls')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);

    if (!pollsError && Array.isArray(pollsData) && pollsData.length > 0) {
      pollsCache = pollsData.map((row) => ({
        ...row,
        context_type: row.context_type === 'story' ? 'story' : 'post',
        options: Array.isArray(row.options) ? row.options : []
      }));
      saveLocalPolls(pollsCache);
    }

    const { data: votesData, error: votesError } = await _supabase
      .from('campus_poll_votes')
      .select('poll_id, voter_email, option_id')
      .limit(500);

    if (!votesError && Array.isArray(votesData)) {
      const merged = { ...votesMap };
      votesData.forEach((v) => {
        if (!v?.poll_id || !v?.voter_email || !v?.option_id) return;
        if (!merged[v.poll_id]) merged[v.poll_id] = {};
        merged[v.poll_id][String(v.voter_email).toLowerCase()] = v.option_id;
      });
      votesMap = merged;
      saveLocalVotes(votesMap);
    }
  } catch (err) {
    if (isNetworkError(err)) renderOfflineBanner(true);
  }

  renderAllPollWidgets();
}

function startPollRealtimeSync() {
  if (!canUseNetwork() || typeof _supabase?.channel !== 'function') return;
  if (pollRealtimeChannel) return;

  try {
    pollRealtimeChannel = _supabase
      .channel('campus-polls-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'campus_polls' }, () => { loadCampusPolls(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'campus_poll_votes' }, () => { loadCampusPolls(); })
      .subscribe();
  } catch (_e) {}
}

window.openCreatePollModal = openCreatePollModal;
window.closeCreatePollModal = closeCreatePollModal;
window.addPollOptionInput = addPollOptionInput;
window.submitNewPoll = submitNewPoll;
window.voteInPoll = voteInPoll;
window.deletePoll = deletePoll;
window.loadCampusPolls = loadCampusPolls;
window.injectPollWidgets = injectPollWidgets;
window.injectNewPostPollOption = injectNewPostPollOption;
window.toggleNewPostPollBuilder = toggleNewPostPollBuilder;
window.resetNewPostPollForm = resetNewPostPollForm;
window.attachPollIfEnabledOnPostPublish = attachPollIfEnabledOnPostPublish;
window.publishPostWithOptionalPoll = publishPostWithOptionalPoll;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    loadCampusPolls();
    startPollRealtimeSync();
  });
} else {
  loadCampusPolls();
  startPollRealtimeSync();
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const modal = document.getElementById('campus-poll-create-modal');
  if (modal && !modal.classList.contains('hidden')) closeCreatePollModal();
});