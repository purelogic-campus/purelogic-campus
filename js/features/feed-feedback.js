// js/features/feed-feedback.js - Feedback-Widget am Ende des Feeds (nur nach jedem 25. Login, atomare RPCs) inkl. Offline-Queue & 10-Sprachen-Support (Punkt 45 & 65)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { validateInputOrAlert } from './moderation.js';
import { getFeedFeedbackLabel } from './feed-feedback-i18n.js';

const FEEDBACK_QUEUE_KEY = 'pure_logic_feed_feedback_queue_v1';
const FEEDBACK_SUBMITTED_KEY = 'pure_logic_feed_feedback_submitted_v1';
const FEEDBACK_COOLDOWN_MS = 10 * 60 * 1000;
const FEED_FEEDBACK_LOGIN_INTERVAL = 25;

const RATING_META = [
  { value: 1, emoji: '😞', key: 'feedFbRate1' },
  { value: 2, emoji: '😕', key: 'feedFbRate2' },
  { value: 3, emoji: '😐', key: 'feedFbRate3' },
  { value: 4, emoji: '😊', key: 'feedFbRate4' },
  { value: 5, emoji: '🤩', key: 'feedFbRate5' }
];

const TOPIC_OPTIONS = [
  { id: 'relevance', key: 'feedFbTopicRelevance' },
  { id: 'variety', key: 'feedFbTopicVariety' },
  { id: 'speed', key: 'feedFbTopicSpeed' },
  { id: 'design', key: 'feedFbTopicDesign' },
  { id: 'community', key: 'feedFbTopicCommunity' }
];

const widgetState = {
  rating: 0,
  topics: new Set(),
  comment: '',
  filter: 'foryou',
  searchQuery: '',
  submitting: false,
  submittedMode: null // null | 'online' | 'offline'
};

const loginState = {
  loginCount: 0,
  lastFeedbackLoginCount: 0
};

function isDeviceOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function readQueue() {
  try {
    const raw = localStorage.getItem(FEEDBACK_QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) {
    return [];
  }
}

function writeQueue(items) {
  try {
    localStorage.setItem(FEEDBACK_QUEUE_KEY, JSON.stringify((items || []).slice(-20)));
  } catch (_e) {}
}

function readSubmittedStamp() {
  try {
    const raw = sessionStorage.getItem(FEEDBACK_SUBMITTED_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_e) {
    return null;
  }
}

function writeSubmittedStamp(mode) {
  try {
    sessionStorage.setItem(FEEDBACK_SUBMITTED_KEY, JSON.stringify({ mode, ts: Date.now(), loginCount: loginState.loginCount }));
  } catch (_e) {}
}

function clearSubmittedStamp() {
  try {
    sessionStorage.removeItem(FEEDBACK_SUBMITTED_KEY);
  } catch (_e) {}
}

function hasRecentSubmission() {
  if (widgetState.submittedMode) return widgetState.submittedMode;
  const stamp = readSubmittedStamp();
  if (stamp && Number(stamp.loginCount || 0) === Number(loginState.loginCount || 0) && Date.now() - Number(stamp.ts || 0) < FEEDBACK_COOLDOWN_MS) {
    return stamp.mode || 'online';
  }
  return null;
}

function isFeedFeedbackEligible() {
  const count = Number(loginState.loginCount || 0);
  if (!Number.isFinite(count) || count <= 0 || count % FEED_FEEDBACK_LOGIN_INTERVAL !== 0) return false;
  if (!hasRecentSubmission() && Number(loginState.lastFeedbackLoginCount || 0) >= count) return false;
  return true;
}

export function resetFeedFeedbackLoginState() {
  loginState.loginCount = 0;
  loginState.lastFeedbackLoginCount = 0;
  widgetState.submittedMode = null;
  clearSubmittedStamp();
}

export async function loadFeedFeedbackLoginState(userDataOrEmail = null) {
  let userData = userDataOrEmail && typeof userDataOrEmail === 'object' ? userDataOrEmail : null;
  const targetEmail = String(userData?.email || (typeof userDataOrEmail === 'string' ? userDataOrEmail : state.currentUserEmail) || '').trim();

  if (!userData && targetEmail && isDeviceOnline()) {
    try {
      const { data } = await _supabase
        .from('users')
        .select('login_count, last_feed_feedback_login_count')
        .eq('email', targetEmail)
        .maybeSingle();
      if (data) userData = data;
    } catch (_e) {}
  }

  if (userData) {
    loginState.loginCount = Math.max(0, Number(userData.login_count || 0) || 0);
    loginState.lastFeedbackLoginCount = Math.max(0, Number(userData.last_feed_feedback_login_count || 0) || 0);
  }
  return { ...loginState, eligible: isFeedFeedbackEligible() };
}

export async function recordUserLoginForFeedFeedback(email) {
  const cleanEmail = String(email || state.currentUserEmail || '').trim();
  if (!cleanEmail || !isDeviceOnline()) return { ...loginState, eligible: isFeedFeedbackEligible() };

  clearSubmittedStamp();
  widgetState.submittedMode = null;

  try {
    const { data: rpcData, error: rpcErr } = await _supabase.rpc('increment_my_login_count');
    const rpcRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (!rpcErr && rpcRow && typeof rpcRow.login_count !== 'undefined') {
      loginState.loginCount = Math.max(0, Number(rpcRow.login_count || 0) || 0);
      loginState.lastFeedbackLoginCount = Math.max(0, Number(rpcRow.last_feed_feedback_login_count || 0) || 0);
      return { ...loginState, eligible: isFeedFeedbackEligible() };
    }

    const { data: userRow, error: selErr } = await _supabase
      .from('users')
      .select('login_count, last_feed_feedback_login_count')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (!selErr && userRow) {
      const nextCount = Math.max(0, Number(userRow.login_count || 0) || 0) + 1;
      const lastDone = Math.max(0, Number(userRow.last_feed_feedback_login_count || 0) || 0);
      await _supabase.from('users').update({ login_count: nextCount }).eq('email', cleanEmail);
      loginState.loginCount = nextCount;
      loginState.lastFeedbackLoginCount = lastDone;
    }
  } catch (err) {
    console.warn('Login-Zähler konnte nicht aktualisiert werden:', err);
  }
  return { ...loginState, eligible: isFeedFeedbackEligible() };
}

async function markFeedbackDoneForCurrentLogin(userEmail, loginCountValue) {
  const targetEmail = String(userEmail || state.currentUserEmail || '').trim();
  const countVal = Math.max(0, Number(loginCountValue || loginState.loginCount || 0) || 0);
  if (countVal > 0) loginState.lastFeedbackLoginCount = Math.max(loginState.lastFeedbackLoginCount, countVal);
  if (!targetEmail || countVal <= 0 || !isDeviceOnline()) return;

  try {
    const { error: rpcErr } = await _supabase.rpc('mark_my_feed_feedback_done', { p_login_count: countVal });
    if (rpcErr) {
      await _supabase.from('users').update({ last_feed_feedback_login_count: countVal }).eq('email', targetEmail);
    }
  } catch (_e) {}
}

export async function flushPendingFeedFeedback() {
  if (!isDeviceOnline() || !state.currentUserEmail) return 0;
  const queue = readQueue();
  if (queue.length === 0) return 0;

  const remaining = [];
  let sentCount = 0;

  for (const entry of queue) {
    try {
      const payload = {
        user_email: String(entry.user_email || state.currentUserEmail).trim().toLowerCase(),
        feed_filter: entry.feed_filter || 'foryou',
        rating: Number(entry.rating) || 3,
        topics: Array.isArray(entry.topics) ? entry.topics : [],
        comment: String(entry.comment || '').slice(0, 400),
        search_query: String(entry.search_query || '').slice(0, 120),
        created_at: entry.created_at || new Date().toISOString()
      };
      const { error } = await _supabase.from('feed_feedback').insert([payload]);
      if (error) {
        if (isNetworkError(error)) remaining.push(entry);
      } else {
        sentCount += 1;
        if (entry.login_count) await markFeedbackDoneForCurrentLogin(payload.user_email, entry.login_count);
      }
    } catch (err) {
      if (isNetworkError(err)) remaining.push(entry);
    }
  }

  writeQueue(remaining);
  return sentCount;
}

function scrollFeedToTop() {
  const feedContainer = document.getElementById('reels-list');
  if (feedContainer) feedContainer.scrollTo({ top: 0, behavior: 'smooth' });
}

function showWidgetError(card, message) {
  const box = card?.querySelector('#feed-feedback-status');
  if (!box) return;
  box.textContent = message;
  box.className = 'feed-feedback-status is-error';
  box.classList.remove('hidden');
}

function clearWidgetStatus(card) {
  const box = card?.querySelector('#feed-feedback-status');
  if (!box) return;
  box.textContent = '';
  box.className = 'feed-feedback-status hidden';
}

function renderCardMarkup(card) {
  const submittedMode = hasRecentSubmission();

  if (submittedMode) {
    const descKey = submittedMode === 'offline' ? 'feedFbThanksOffline' : 'feedFbThanksDesc';
    card.innerHTML = `
      <div class="feed-feedback-done">
        <div class="feed-feedback-header-row">
          <span class="feed-feedback-badge">${escapeHtml(getFeedFeedbackLabel('feedFbBadge'))}</span>
          <button type="button" class="btn btn-secondary btn-sm feed-feedback-top-btn">${escapeHtml(getFeedFeedbackLabel('feedFbScrollTopBtn'))}</button>
        </div>
        <h3 id="feed-feedback-title" class="feed-feedback-title">${escapeHtml(getFeedFeedbackLabel('feedFbThanksTitle'))}</h3>
        <p class="feed-feedback-subtitle">${escapeHtml(getFeedFeedbackLabel(descKey))}</p>
        <div class="feed-feedback-done-actions">
          <button type="button" class="btn btn-secondary btn-sm feed-feedback-reset-btn">${escapeHtml(getFeedFeedbackLabel('feedFbNewBtn'))}</button>
        </div>
      </div>
    `;

    card.querySelector('.feed-feedback-top-btn')?.addEventListener('click', scrollFeedToTop);
    card.querySelector('.feed-feedback-reset-btn')?.addEventListener('click', () => {
      widgetState.rating = 0;
      widgetState.topics.clear();
      widgetState.comment = '';
      widgetState.submittedMode = null;
      clearSubmittedStamp();
      renderCardMarkup(card);
    });
    return;
  }

  const activeRatingMeta = RATING_META.find((r) => r.value === widgetState.rating);
  const activeRatingText = activeRatingMeta ? `${activeRatingMeta.value}/5 – ${getFeedFeedbackLabel(activeRatingMeta.key)}` : '';

  const starsHtml = RATING_META.map((item) => {
    const isActive = widgetState.rating === item.value;
    const label = getFeedFeedbackLabel(item.key);
    return `<button type="button" class="feed-feedback-rate-btn ${isActive ? 'is-active' : ''}" data-rating="${item.value}" aria-pressed="${isActive}" aria-label="${item.value}/5: ${escapeHtml(label)}" title="${escapeHtml(label)}"><span class="feed-feedback-rate-emoji" aria-hidden="true">${item.emoji}</span><span class="feed-feedback-rate-num">${item.value}</span></button>`;
  }).join('');

  const topicsHtml = TOPIC_OPTIONS.map((topic) => {
    const isSelected = widgetState.topics.has(topic.id);
    return `<button type="button" class="feed-feedback-topic-chip ${isSelected ? 'is-selected' : ''}" data-topic="${topic.id}" aria-pressed="${isSelected}">${escapeHtml(getFeedFeedbackLabel(topic.key))}</button>`;
  }).join('');

  card.innerHTML = `
    <div class="feed-feedback-header-row">
      <span class="feed-feedback-badge">${escapeHtml(getFeedFeedbackLabel('feedFbBadge'))}</span>
      <button type="button" class="btn btn-secondary btn-sm feed-feedback-top-btn">${escapeHtml(getFeedFeedbackLabel('feedFbScrollTopBtn'))}</button>
    </div>
    <h3 id="feed-feedback-title" class="feed-feedback-title">${escapeHtml(getFeedFeedbackLabel('feedFbTitle'))}</h3>
    <p class="feed-feedback-subtitle">${escapeHtml(getFeedFeedbackLabel('feedFbSubtitle'))}</p>
    <div class="feed-feedback-rating-group" role="group" aria-label="${escapeHtml(getFeedFeedbackLabel('feedFbRatingLabel'))}">${starsHtml}</div>
    <div id="feed-feedback-rating-hint" class="feed-feedback-rating-hint" aria-live="polite">${escapeHtml(activeRatingText)}</div>
    <div class="feed-feedback-section">
      <div class="feed-feedback-section-label">${escapeHtml(getFeedFeedbackLabel('feedFbTopicsLabel'))}</div>
      <div class="feed-feedback-topics-row">${topicsHtml}</div>
    </div>
    <div class="feed-feedback-section">
      <label for="feed-feedback-comment" class="feed-feedback-section-label">${escapeHtml(getFeedFeedbackLabel('feedFbCommentLabel'))}</label>
      <textarea id="feed-feedback-comment" class="feed-feedback-textarea" rows="2" maxlength="400" placeholder="${escapeHtml(getFeedFeedbackLabel('feedFbCommentPlaceholder'))}">${escapeHtml(widgetState.comment)}</textarea>
    </div>
    <div id="feed-feedback-status" class="feed-feedback-status hidden" role="status" aria-live="polite"></div>
    <button type="button" id="feed-feedback-submit-btn" class="btn feed-feedback-submit-btn" ${widgetState.submitting ? 'disabled' : ''}>${escapeHtml(getFeedFeedbackLabel(widgetState.submitting ? 'feedFbSubmitting' : 'feedFbSubmitBtn'))}</button>
  `;

  card.querySelector('.feed-feedback-top-btn')?.addEventListener('click', scrollFeedToTop);

  card.querySelectorAll('.feed-feedback-rate-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      widgetState.rating = Number(btn.getAttribute('data-rating')) || 0;
      clearWidgetStatus(card);
      card.querySelectorAll('.feed-feedback-rate-btn').forEach((other) => {
        const active = (Number(other.getAttribute('data-rating')) || 0) === widgetState.rating;
        other.classList.toggle('is-active', active);
        other.setAttribute('aria-pressed', String(active));
      });
      const hintEl = card.querySelector('#feed-feedback-rating-hint');
      const meta = RATING_META.find((r) => r.value === widgetState.rating);
      if (hintEl && meta) hintEl.textContent = `${meta.value}/5 – ${getFeedFeedbackLabel(meta.key)}`;
    });
  });

  card.querySelectorAll('.feed-feedback-topic-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const topicId = chip.getAttribute('data-topic');
      if (!topicId) return;
      if (widgetState.topics.has(topicId)) {
        widgetState.topics.delete(topicId);
        chip.classList.remove('is-selected');
        chip.setAttribute('aria-pressed', 'false');
      } else {
        widgetState.topics.add(topicId);
        chip.classList.add('is-selected');
        chip.setAttribute('aria-pressed', 'true');
      }
    });
  });

  const textarea = card.querySelector('#feed-feedback-comment');
  textarea?.addEventListener('input', () => { widgetState.comment = textarea.value; });
  card.querySelector('#feed-feedback-submit-btn')?.addEventListener('click', () => submitFeedFeedback(card));
}

async function submitFeedFeedback(card) {
  if (widgetState.submitting) return;
  clearWidgetStatus(card);

  if (!widgetState.rating || widgetState.rating < 1 || widgetState.rating > 5) {
    showWidgetError(card, getFeedFeedbackLabel('feedFbPickRatingErr'));
    return;
  }

  const commentText = String(widgetState.comment || '').trim().slice(0, 400);
  if (commentText && !validateInputOrAlert(commentText)) return;

  const entry = {
    user_email: String(state.currentUserEmail || 'anonymous@uni.at').trim().toLowerCase(),
    feed_filter: widgetState.filter || state.currentReelFilter || 'foryou',
    rating: widgetState.rating,
    topics: Array.from(widgetState.topics),
    comment: commentText,
    search_query: String(widgetState.searchQuery || '').slice(0, 120),
    created_at: new Date().toISOString()
  };

  if (!isDeviceOnline() || !state.currentUserEmail) {
    const queue = readQueue();
    queue.push({ ...entry, login_count: loginState.loginCount });
    writeQueue(queue);
    if (!isDeviceOnline()) renderOfflineBanner(true);
    loginState.lastFeedbackLoginCount = Math.max(loginState.lastFeedbackLoginCount, loginState.loginCount);
    widgetState.submittedMode = 'offline';
    writeSubmittedStamp('offline');
    renderCardMarkup(card);
    return;
  }

  widgetState.submitting = true;
  const submitBtn = card.querySelector('#feed-feedback-submit-btn');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = getFeedFeedbackLabel('feedFbSubmitting');
  }

  try {
    const { error } = await _supabase.from('feed_feedback').insert([entry]);
    if (error) throw error;
    await markFeedbackDoneForCurrentLogin(state.currentUserEmail, loginState.loginCount);
    widgetState.submittedMode = 'online';
    writeSubmittedStamp('online');
    renderCardMarkup(card);
  } catch (err) {
    if (isNetworkError(err)) {
      renderOfflineBanner(true);
      const queue = readQueue();
      queue.push({ ...entry, login_count: loginState.loginCount });
      writeQueue(queue);
      loginState.lastFeedbackLoginCount = Math.max(loginState.lastFeedbackLoginCount, loginState.loginCount);
      widgetState.submittedMode = 'offline';
      writeSubmittedStamp('offline');
      renderCardMarkup(card);
    } else {
      showWidgetError(card, err?.message || 'Feedback konnte nicht gespeichert werden.');
    }
  } finally {
    widgetState.submitting = false;
    const btnAfter = card.querySelector('#feed-feedback-submit-btn');
    if (btnAfter) {
      btnAfter.disabled = false;
      btnAfter.textContent = getFeedFeedbackLabel('feedFbSubmitBtn');
    }
  }
}

export function appendFeedFeedbackWidget(feedContainer, options = {}) {
  if (!feedContainer) return null;
  widgetState.filter = options.filter || state.currentReelFilter || 'foryou';
  widgetState.searchQuery = options.searchQuery || '';

  const existing = document.getElementById('feed-feedback-widget');
  if (existing) existing.remove();

  if (isDeviceOnline() && state.currentUserEmail) {
    flushPendingFeedFeedback().catch(() => {});
  }

  if (!isFeedFeedbackEligible()) return null;

  const card = document.createElement('section');
  card.id = 'feed-feedback-widget';
  card.className = 'feed-feedback-card container-box';
  card.setAttribute('aria-labelledby', 'feed-feedback-title');

  renderCardMarkup(card);
  feedContainer.appendChild(card);
  return card;
}

export function refreshFeedFeedbackLanguage() {
  const card = document.getElementById('feed-feedback-widget');
  if (!card) return;
  if (!isFeedFeedbackEligible()) { card.remove(); return; }
  renderCardMarkup(card);
}

window.appendFeedFeedbackWidget = appendFeedFeedbackWidget;
window.flushPendingFeedFeedback = flushPendingFeedFeedback;
window.refreshFeedFeedbackLanguage = refreshFeedFeedbackLanguage;
window.loadFeedFeedbackLoginState = loadFeedFeedbackLoginState;
window.recordUserLoginForFeedFeedback = recordUserLoginForFeedFeedback;
window.resetFeedFeedbackLoginState = resetFeedFeedbackLoginState;