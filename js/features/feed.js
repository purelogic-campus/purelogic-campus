// js/features/feed.js - Campus-Feed & Medien Modul (TikTok-Snap-Feed, Ambient-Backdrop, Inline-Suche UX-Punkt 3, Batch-Queries Punkt 67, Hashtag-Suche, Offline-Fallback & Punkt 35/36/38/43/45/47/49/51/65)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { openContentReportModal } from './moderation-log.js';
import { sendInteractionPush } from './notifications.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { loadPublicStoryHighlights } from './story-highlights.js';
import { appendFeedFeedbackWidget } from './feed-feedback.js';
import { getAccountTypeLabel } from './account-type-i18n.js';
import { canViewAuthorPosts, checkAuthorPostVisibility, isCurrentUserStudent } from './privacy-settings.js';
import { getPrivacyLabel } from './privacy-settings-i18n.js';
import { prefetchStaffBadges, renderStaffBadgeHtml, cacheStaffMeta } from './staff-verification.js';

const FEED_CACHE_KEY = 'pure_logic_cached_feed_posts_v1';

let selectedMediaFile = null;
let observer = null;
let activeCommentPostId = null;
let activeSearchQuery = '';
let searchListenersInitialized = false;
let keyboardNavInitialized = false;

function isDeviceOnline() { return typeof navigator === 'undefined' || navigator.onLine !== false; }

function readCachedFeedPosts() {
  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) { return []; }
}

function writeCachedFeedPosts(posts) {
  try {
    if (!Array.isArray(posts)) return;
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(posts.slice(0, 30)));
  } catch (_e) {}
}

function escapeHtmlAttr(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtmlText(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function getFollowButtonLabels() {
  try {
    const lang = (localStorage.getItem('pure_logic_lang') || localStorage.getItem('lang') || 'de').toLowerCase();
    const t = window.translations?.[lang] || window.translations?.de || {};
    return { follow: t.followBtn || '+ Folgen', following: t.followingBtn || '✓ Gefolgt' };
  } catch (_e) { return { follow: '+ Folgen', following: '✓ Gefolgt' }; }
}

export async function fetchMyFollowingSet() {
  const followedSet = new Set();
  if (!state.currentUserEmail || !isDeviceOnline()) return followedSet;
  try {
    const { data: follows, error } = await _supabase
      .from('follows')
      .select('following_email')
      .ilike('follower_email', state.currentUserEmail);
    if (!error && Array.isArray(follows)) {
      follows.forEach((f) => { if (f?.following_email) followedSet.add(String(f.following_email).trim().toLowerCase()); });
    }
  } catch (_e) {}
  return followedSet;
}

export function syncAllFollowButtonsUi(targetEmail, isFollowing) {
  const normalizedTarget = String(targetEmail || '').trim().toLowerCase();
  if (!normalizedTarget) return;
  const labels = getFollowButtonLabels();
  document.querySelectorAll('[data-follow-email]').forEach((btn) => {
    const btnEmail = String(btn.getAttribute('data-follow-email') || '').trim().toLowerCase();
    if (btnEmail !== normalizedTarget) return;
    btn.classList.toggle('is-following', Boolean(isFollowing));
    btn.setAttribute('aria-pressed', String(Boolean(isFollowing)));
    btn.textContent = isFollowing ? labels.following : labels.follow;
    const targetName = btn.getAttribute('data-follow-name') || normalizedTarget.split('@')[0];
    btn.setAttribute('aria-label', isFollowing ? `${targetName} nicht mehr folgen` : `${targetName} folgen`);
  });
  try {
    window.dispatchEvent(new CustomEvent('pure-logic-follow-changed', {
      detail: { targetEmail: normalizedTarget, isFollowing: Boolean(isFollowing) }
    }));
  } catch (_e) {}
}

export async function refreshMyFollowerStats() {
  const statsEl = document.getElementById('follower-stats');
  if (!statsEl || !state.currentUserEmail || !isDeviceOnline()) return;
  try {
    const [{ count: followersCount }, { count: followingCount }] = await Promise.all([
      _supabase.from('follows').select('*', { count: 'exact', head: true }).ilike('following_email', state.currentUserEmail),
      _supabase.from('follows').select('*', { count: 'exact', head: true }).ilike('follower_email', state.currentUserEmail)
    ]);
    statsEl.textContent = `${followersCount || 0} Follower • ${followingCount || 0} Gefolgt`;
  } catch (_e) {}
}

function normalizeSearchQuery(rawQuery) { return String(rawQuery || '').trim().toLowerCase(); }

function syncFeedSearchToggleState() {
  const drawer = document.getElementById('feed-search-drawer');
  const toggleBtn = document.getElementById('feed-search-toggle-btn');
  if (!toggleBtn) return;
  const isOpen = Boolean(drawer && !drawer.classList.contains('hidden'));
  toggleBtn.setAttribute('aria-expanded', String(isOpen));
  toggleBtn.classList.toggle('is-active', isOpen || Boolean(activeSearchQuery));
}

export function toggleFeedSearchBar(forceOpen = null) {
  const drawer = document.getElementById('feed-search-drawer');
  const searchInput = document.getElementById('feed-search-input');
  if (!drawer) return false;
  const shouldOpen = typeof forceOpen === 'boolean' ? forceOpen : drawer.classList.contains('hidden');
  drawer.classList.toggle('hidden', !shouldOpen);
  syncFeedSearchToggleState();
  if (shouldOpen && searchInput) requestAnimationFrame(() => searchInput.focus());
  return shouldOpen;
}

function ensureActiveSearchBanner() {
  syncFeedSearchToggleState();
  const feedList = document.getElementById('reels-list');
  if (!feedList || !feedList.parentElement) return null;
  let banner = document.getElementById('feed-active-search-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'feed-active-search-banner';
    banner.className = 'hidden';
    banner.style.cssText = 'display: none; align-items: center; justify-content: space-between; gap: 10px; margin: 8px 12px 2px; padding: 8px 12px; border-radius: 12px; background: rgba(124, 58, 237, 0.16); border: 1px solid var(--cyber-border-neon); color: var(--text); font-size: 12px; font-weight: 700; flex-shrink: 0;';
    feedList.parentElement.insertBefore(banner, feedList);
  }
  if (!activeSearchQuery) {
    banner.classList.add('hidden');
    banner.style.display = 'none';
    banner.innerHTML = '';
    return banner;
  }
  const isTag = activeSearchQuery.startsWith('#') && activeSearchQuery.length > 1;
  const labelText = isTag
    ? `Hashtag-Filter aktiv: <span style="color: var(--primary-text); font-weight: 900;">${escapeHtmlText(activeSearchQuery)}</span>`
    : `Suchfilter aktiv: <span style="color: var(--primary-text); font-weight: 900;">"${escapeHtmlText(activeSearchQuery)}"</span>`;
  banner.innerHTML = `
    <span>🔎 ${labelText}</span>
    <button type="button" onclick="window.clearFeedSearch()" aria-label="Suchfilter zurücksetzen" style="background: var(--surface-subtle); border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 4px 10px; font-size: 11px; font-weight: 800; cursor: pointer; flex-shrink: 0;">✕ Filter löschen</button>
  `;
  banner.classList.remove('hidden');
  banner.style.display = 'flex';
  return banner;
}

function syncFeedNoticeBanners(feedList, { isOfflineFallback = false, showPrivacyNotice = false } = {}) {
  if (!feedList || !feedList.parentElement) return;
  let offlineBanner = document.getElementById('feed-offline-notice-banner');
  if (!isOfflineFallback) {
    offlineBanner?.remove();
  } else {
    if (!offlineBanner) {
      offlineBanner = document.createElement('div');
      offlineBanner.id = 'feed-offline-notice-banner';
      offlineBanner.className = 'offline-fallback-box';
      offlineBanner.style.margin = '6px 12px 2px';
      feedList.parentElement.insertBefore(offlineBanner, feedList);
    }
    offlineBanner.innerHTML = `
      <div class="offline-fallback-title">📡 Offline-Feed (zwischengespeicherte Beiträge)</div>
      <div class="offline-fallback-desc">Du bist aktuell offline. Neue Beiträge und Interaktionen stehen wieder bereit, sobald eine Verbindung besteht.</div>
      <button type="button" class="btn btn-secondary btn-sm" onclick="window.retryNetworkSync && window.retryNetworkSync()">Neu verbinden 🔄</button>
    `;
  }
  let privacyBanner = document.getElementById('feed-privacy-notice-banner');
  if (!showPrivacyNotice) {
    privacyBanner?.remove();
  } else {
    if (!privacyBanner) {
      privacyBanner = document.createElement('div');
      privacyBanner.id = 'feed-privacy-notice-banner';
      privacyBanner.className = 'privacy-feedback-box is-info';
      privacyBanner.style.cssText = 'margin: 6px 12px 2px; flex-shrink: 0;';
      feedList.parentElement.insertBefore(privacyBanner, feedList);
    }
    privacyBanner.textContent = getPrivacyLabel('privacyFeedFilteredNotice');
  }
}

function scrollToReelSlide(targetIndex) {
  const feedContainer = document.getElementById('reels-list');
  if (!feedContainer) return;
  const slides = Array.from(feedContainer.querySelectorAll('.reel-snap-slide, .feed-feedback-card'));
  const clamped = Math.max(0, Math.min(slides.length - 1, targetIndex));
  const target = slides[clamped];
  if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function initFeedKeyboardNavigation() {
  if (keyboardNavInitialized) return;
  keyboardNavInitialized = true;
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'PageDown' && event.key !== 'PageUp') return;
    const reelsTab = document.getElementById('tab-reels');
    if (!reelsTab || reelsTab.classList.contains('hidden')) return;
    const activeEl = document.activeElement;
    if (activeEl && /^(INPUT|TEXTAREA|SELECT)$/.test(activeEl.tagName)) return;
    const openModal = document.querySelector('#comments-modal:not(.hidden), #dynamic-info-modal:not(.hidden), #public-profile-modal:not(.hidden), #media-upload-modal:not(.hidden), #content-report-modal:not(.hidden), #crush-modal:not(.hidden)');
    if (openModal) return;
    const feedContainer = document.getElementById('reels-list');
    if (!feedContainer) return;
    const slides = Array.from(feedContainer.querySelectorAll('.reel-snap-slide, .feed-feedback-card'));
    if (slides.length <= 1) return;
    const containerTop = feedContainer.scrollTop;
    let currentIndex = 0;
    let bestDistance = Infinity;
    slides.forEach((slide, idx) => {
      const dist = Math.abs(slide.offsetTop - containerTop);
      if (dist < bestDistance) { bestDistance = dist; currentIndex = idx; }
    });
    const isNext = event.key === 'ArrowDown' || event.key === 'PageDown';
    const nextIndex = isNext ? currentIndex + 1 : currentIndex - 1;
    if (nextIndex >= 0 && nextIndex < slides.length) {
      event.preventDefault();
      scrollToReelSlide(nextIndex);
    }
  });
}

export function initFeedSearchControls() {
  initFeedKeyboardNavigation();
  syncFeedSearchToggleState();
  if (searchListenersInitialized) return;
  const searchInput = document.getElementById('feed-search-input');
  if (!searchInput) return;
  searchListenersInitialized = true;
  searchInput.addEventListener('input', (event) => {
    const nextQuery = normalizeSearchQuery(event.target.value);
    if (nextQuery === activeSearchQuery) return;
    activeSearchQuery = nextQuery;
    if (!nextQuery) loadCampusFeed(state.currentReelFilter || 'foryou');
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); window.runFeedSearch(searchInput.value); }
    else if (event.key === 'Escape') { event.preventDefault(); window.clearFeedSearch(); }
  });
}

window.runFeedSearch = function(queryOverride) {
  const searchInput = document.getElementById('feed-search-input');
  const sourceVal = typeof queryOverride === 'string' ? queryOverride : (searchInput ? searchInput.value : '');
  if (searchInput && typeof queryOverride === 'string') searchInput.value = queryOverride;
  activeSearchQuery = normalizeSearchQuery(sourceVal);
  if (typeof window.switchTab === 'function') window.switchTab('reels');
  loadCampusFeed(state.currentReelFilter || 'foryou');
};

window.clearFeedSearch = function() {
  const searchInput = document.getElementById('feed-search-input');
  if (searchInput) searchInput.value = '';
  activeSearchQuery = '';
  toggleFeedSearchBar(false);
  loadCampusFeed(state.currentReelFilter || 'foryou');
};

export function parseHashtagsInText(text) {
  if (!text) return '';
  const safeText = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return safeText.replace(/#([a-zA-Z0-9_äöüÄÖÜß]+)/g, (_match, tagName) => {
    const safeTag = escapeHtmlAttr(`#${tagName}`);
    return `<button type="button" class="hashtag-link" onclick="searchByHashtag('${safeTag}')" aria-label="Nach Hashtag ${safeTag} suchen" style="background: transparent; border: none; padding: 0 2px; border-radius: 4px; color: var(--cyber-cyan); font-weight: 800; font-size: inherit; cursor: pointer; display: inline;">#${tagName}</button>`;
  });
}

window.searchByHashtag = function(tag) {
  const normalizedTag = normalizeSearchQuery(tag);
  if (!normalizedTag) return;
  const formattedTag = normalizedTag.startsWith('#') ? normalizedTag : `#${normalizedTag}`;
  const searchInput = document.getElementById('feed-search-input');
  if (searchInput) searchInput.value = formattedTag;
  activeSearchQuery = formattedTag;
  if (typeof window.switchTab === 'function') window.switchTab('reels');
  loadCampusFeed(state.currentReelFilter || 'foryou');
};

export function processAndResizeImage(file, maxDimension = 1080) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (e) => {
      const img = new Image();
      img.src = e.target.result;
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) { height = Math.round((height * maxDimension) / width); width = maxDimension; }
          else { width = Math.round((width * maxDimension) / height); height = maxDimension; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        canvas.toBlob((blob) => {
          if (blob) resolve(new File([blob], file.name, { type: 'image/jpeg', lastModified: Date.now() }));
          else reject(new Error('Canvas conversion failed'));
        }, 'image/jpeg', 0.88);
      };
      img.onerror = (err) => reject(err);
    };
    reader.onerror = (err) => reject(err);
  });
}

export async function claimActiveDrop() {
  if (!state.currentUserEmail) { alert('Bitte logge dich zuerst ein, um den Drop einzusammeln!'); return; }
  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    alert('Keine Internetverbindung. Flash Drop kann im Offline-Modus nicht eingesammelt werden.');
    return;
  }
  try {
    const { data: newScore, error } = await _supabase.rpc('award_my_points', { p_action: 'flash_drop' });
    if (error) throw error;
    const scoreBadge = document.getElementById('score');
    if (scoreBadge) scoreBadge.textContent = `${newScore} P`;
    const pointsPageBadge = document.getElementById('points-page-score-badge');
    if (pointsPageBadge) pointsPageBadge.textContent = `${newScore} P`;
    alert('🎉 Flash Drop erfolgreich eingesammelt! +50 Punkte ⚡');
    const banner = document.getElementById('campus-drop-banner');
    if (banner) banner.style.display = 'none';
  } catch (err) {
    console.error('Fehler beim Einlösen des Drops:', err);
    if (isNetworkError(err)) {
      renderOfflineBanner(true);
      alert('Netzwerkverlust beim Einsammeln des Drops. Bitte versuche es gleich erneut.');
    } else {
      alert('Fehler beim Einsammeln des Drops.');
    }
  }
}

export function openUploadModal() { document.getElementById('media-upload-modal')?.classList.remove('hidden'); }

export function closeMediaUploadModal() {
  document.getElementById('media-upload-modal')?.classList.add('hidden');
  selectedMediaFile = null;
  const preview = document.getElementById('trim-video-preview');
  if (preview) preview.src = '';
  document.getElementById('trimmer-container')?.classList.add('hidden');
  const fileInput = document.getElementById('media-file-input');
  if (fileInput) fileInput.value = '';
  const captionInput = document.getElementById('media-caption-input');
  if (captionInput) captionInput.value = '';
}

export function handleMediaSelection(event) {
  const file = event.target.files[0];
  if (!file) return;
  selectedMediaFile = file;
  const trimmerContainer = document.getElementById('trimmer-container');
  const videoPreview = document.getElementById('trim-video-preview');
  const infoText = document.getElementById('video-duration-info');
  if (trimmerContainer) trimmerContainer.classList.remove('hidden');
  if (file.type.startsWith('video/')) {
    const fileURL = URL.createObjectURL(file);
    if (videoPreview) {
      videoPreview.src = fileURL;
      videoPreview.onloadedmetadata = function() {
        const duration = Math.round(videoPreview.duration);
        if (infoText) {
          if (duration > 30) { infoText.textContent = `⚠️ Achtung: Das Video ist ${duration}s lang (Empfohlen: max. 30s).`; infoText.style.color = '#f59e0b'; }
          else { infoText.textContent = `✅ Video-Länge: ${duration}s (Perfekt für Campus-Reels!)`; infoText.style.color = '#10b981'; }
        }
      };
    }
  } else if (file.type.startsWith('image/')) {
    if (videoPreview) videoPreview.src = '';
    if (infoText) { infoText.textContent = `🖼️ Bild ausgewählt: ${file.name} (Wird automatisch optimiert)`; infoText.style.color = '#818cf8'; }
  }
}

export async function uploadTrimmedMedia() {
  if (!selectedMediaFile) { alert('Bitte wähle zuerst eine Mediendatei aus.'); return; }
  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    alert('Du bist aktuell offline. Medien-Uploads sind erst wieder mit Internetverbindung möglich.');
    return;
  }
  const captionInput = document.getElementById('media-caption-input');
  const caption = captionInput ? captionInput.value.trim() : '';
  if (!validateInputOrAlert(caption)) return;
  let fileToUpload = selectedMediaFile;
  if (selectedMediaFile.type.startsWith('image/')) {
    try { fileToUpload = await processAndResizeImage(selectedMediaFile, 1080); }
    catch (resizeErr) { console.warn('Bild-Skalierung fehlgeschlagen, benutze Originaldatei:', resizeErr); }
  }
  try {
    const fileExt = fileToUpload.name.split('.').pop();
    const filePath = `uploads/${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${fileExt}`;
    const { error: uploadError } = await _supabase.storage.from('campus_media').upload(filePath, fileToUpload);
    if (uploadError) {
      if (isNetworkError(uploadError)) { renderOfflineBanner(true); alert('Netzwerkverbindung während des Uploads verloren. Bitte versuche es erneut.'); return; }
      alert('Fehler beim Hochladen der Datei in den Speicher.');
      return;
    }
    const { data: urlData } = _supabase.storage.from('campus_media').getPublicUrl(filePath);
    const mediaUrl = urlData ? urlData.publicUrl : '';
    const { error: dbError } = await _supabase.from('media_posts').insert([{
      id: crypto.randomUUID(),
      author_email: state.currentUserEmail || 'student@uni.at',
      caption,
      media_url: mediaUrl,
      media_type: selectedMediaFile.type.startsWith('video/') ? 'video' : 'image',
      views: 0,
      liked_by: [],
      created_at: new Date().toISOString()
    }]);
    if (dbError) {
      if (isNetworkError(dbError)) renderOfflineBanner(true);
      alert('Fehler beim Speichern in der Datenbank: ' + dbError.message);
      return;
    }
    alert('Erfolgreich hochgeladen! Dein Beitrag ist jetzt im Feed sichtbar 🚀');
    closeMediaUploadModal();
    loadCampusFeed(state.currentReelFilter || 'foryou');
    loadMyProfilePosts();
  } catch (err) {
    console.error('Unerwarteter Fehler:', err);
    if (isNetworkError(err)) { renderOfflineBanner(true); alert('Keine Internetverbindung. Der Upload wurde abgebrochen.'); }
    else alert('Ein unerwarteter Fehler ist aufgetreten.');
  }
}

async function incrementPostView(postId) {
  if (!isDeviceOnline()) return;
  try {
    const { data: nextViews, error } = await _supabase.rpc('increment_post_view', { p_post_id: String(postId) });
    if (!error && typeof nextViews === 'number') {
      const viewEl = document.getElementById(`view-count-${postId}`);
      if (viewEl) viewEl.textContent = `👁️ ${nextViews}`;
    }
  } catch (err) { console.warn('View-Update fehlgeschlagen:', err); }
}

window.likePost = async function(postId) {
  if (!state.currentUserEmail) { alert('Bitte logge dich ein, um Beiträge zu liken.'); return; }
  if (!isDeviceOnline()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Likes sind im Offline-Modus pausiert.'); return; }
  try {
    const { data: postData, error: fetchErr } = await _supabase.from('media_posts').select('liked_by, author_email').eq('id', postId).single();
    if (fetchErr) throw fetchErr;
    let likedByList = Array.isArray(postData?.liked_by) ? [...postData.liked_by] : [];
    const index = likedByList.indexOf(state.currentUserEmail);
    if (index > -1) likedByList.splice(index, 1);
    else likedByList.push(state.currentUserEmail);
    const { error: updErr } = await _supabase.from('media_posts').update({ liked_by: likedByList }).eq('id', postId);
    if (updErr) throw updErr;
    if (index === -1 && postData?.author_email) {
      await sendInteractionPush({ type: 'like', recipientEmail: postData.author_email, actorEmail: state.currentUserEmail, postId });
    }
    const likeCountEl = document.getElementById(`like-count-${postId}`);
    if (likeCountEl) {
      likeCountEl.textContent = `${likedByList.length} ❤️`;
      likeCountEl.setAttribute('aria-label', `Beitrag liken, aktuell ${likedByList.length} Likes`);
    }
  } catch (err) {
    console.warn('Like-Fehler:', err);
    if (isNetworkError(err)) { renderOfflineBanner(true); alert('Netzwerkverlust: Like konnte nicht gespeichert werden.'); }
  }
};

window.openLikesModal = async function(postId) {
  const modal = document.getElementById('dynamic-info-modal') || createInfoModal();
  const title = document.getElementById('dynamic-modal-title');
  const content = document.getElementById('dynamic-modal-content');
  if (title) title.textContent = 'Geliked von ❤️';
  if (content) content.innerHTML = '<p style="color: var(--text-muted); font-size: 12px;">Lade Personen...</p>';
  modal.classList.remove('hidden');
  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    if (content) content.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align: center;">Offline – Liker-Liste kann ohne Internetverbindung nicht geladen werden.</p>';
    return;
  }
  try {
    const { data: postData, error } = await _supabase.from('media_posts').select('liked_by, author_email').eq('id', postId).single();
    if (error) throw error;
    if (postData?.author_email) {
      const visibility = await checkAuthorPostVisibility(postData.author_email);
      if (!visibility.allowed) {
        content.innerHTML = `<p style="color: var(--text-muted); font-size: 12px; text-align: center;">${escapeHtmlText(visibility.noticeText || getPrivacyLabel('privacyPostsHiddenProfileNotice'))}</p>`;
        return;
      }
    }
    const likedByList = Array.isArray(postData?.liked_by) ? postData.liked_by.filter(Boolean) : [];
    if (likedByList.length === 0) { content.innerHTML = '<p style="color: var(--text-muted); font-size: 12px;">Noch keine Likes für diesen Beitrag.</p>'; return; }
    const [usersMap] = await Promise.all([fetchUsersMapByEmails(likedByList), prefetchStaffBadges(likedByList)]);
    content.innerHTML = '<div style="display: flex; flex-direction: column; gap: 8px;"></div>';
    const listContainer = content.firstElementChild;
    for (const email of likedByList) {
      const normalizedEmail = String(email).trim().toLowerCase();
      const userData = usersMap.get(normalizedEmail);
      const name = userData?.full_name || String(email).split('@')[0];
      const avatar = userData?.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150';
      const safeName = escapeHtmlText(name);
      const staffBadge = renderStaffBadgeHtml(email, { compact: true, clickable: false });
      const item = document.createElement('button');
      item.type = 'button';
      item.style.cssText = 'display: flex; align-items: center; gap: 10px; background: rgba(255,255,255,0.04); padding: 8px; border-radius: 10px; cursor: pointer; border: none; width: 100%; text-align: left; flex-wrap: wrap;';
      item.setAttribute('aria-label', `Profil von ${safeName} öffnen`);
      item.onclick = () => { modal.classList.add('hidden'); window.openPublicProfile(email); };
      item.innerHTML = `<img src="${avatar}" style="width: 32px; height: 32px; border-radius: 50%; object-fit: cover;" alt="Avatar von ${safeName}"><span style="font-size: 12px; font-weight: 700; color: var(--text);">${safeName}</span>${staffBadge}`;
      listContainer.appendChild(item);
    }
  } catch (err) {
    console.error('Fehler beim Laden der Likes:', err);
    if (isNetworkError(err)) renderOfflineBanner(true);
    if (content) content.innerHTML = '<p style="color: #ef4444; font-size: 12px; text-align: center;">Liker-Liste konnte wegen eines Verbindungsfehlers nicht geladen werden.</p>';
  }
};

window.openCommentsModal = async function(postId) {
  activeCommentPostId = postId;
  const modal = document.getElementById('comments-modal') || createCommentsModal();
  modal.classList.remove('hidden');
  await loadCommentsForPost(postId);
};

async function loadCommentsForPost(postId) {
  const listContainer = document.getElementById('comments-list-container');
  const commentInput = document.getElementById('new-comment-input');
  if (!listContainer) return;
  if (commentInput) commentInput.disabled = false;
  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    listContainer.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align: center; padding: 20px;">Offline – Kommentare können aktuell nicht geladen werden.</p>';
    return;
  }
  listContainer.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align: center;">Lade Kommentare...</p>';
  try {
    const { data: postMeta } = await _supabase.from('media_posts').select('author_email').eq('id', postId).maybeSingle();
    if (postMeta?.author_email) {
      const visibility = await checkAuthorPostVisibility(postMeta.author_email);
      if (!visibility.allowed) {
        if (commentInput) commentInput.disabled = true;
        listContainer.innerHTML = `<p style="color: var(--text-muted); font-size: 12px; text-align: center; padding: 20px;">${escapeHtmlText(visibility.noticeText || getPrivacyLabel('privacyPostsHiddenProfileNotice'))}</p>`;
        return;
      }
    }
    const { data: comments, error } = await _supabase.from('comments').select('*').eq('post_id', postId).order('created_at', { ascending: true });
    if (error) throw error;
    if (!comments || comments.length === 0) {
      listContainer.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align: center; padding: 20px;">Noch keine Kommentare. Schreib den ersten! 💬</p>';
      return;
    }
    const commentAuthors = comments.map((c) => c.author_email).filter(Boolean);
    const [usersMap] = await Promise.all([fetchUsersMapByEmails(commentAuthors), prefetchStaffBadges(commentAuthors)]);
    listContainer.innerHTML = '';
    for (const c of comments) {
      const normalizedAuthor = String(c.author_email || '').trim().toLowerCase();
      const userData = usersMap.get(normalizedAuthor);
      const authorName = userData?.full_name || String(c.author_email || '').split('@')[0];
      const authorAvatar = userData?.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150';
      const staffBadge = renderStaffBadgeHtml(c.author_email, { compact: true, clickable: true });
      const commentItem = document.createElement('div');
      commentItem.style.cssText = 'display: flex; gap: 10px; background: var(--surface-subtle); border: 1px solid var(--border); padding: 10px; border-radius: 10px; align-items: flex-start;';
      commentItem.innerHTML = `
        <button type="button" onclick="document.getElementById('comments-modal').classList.add('hidden'); window.openPublicProfile('${escapeHtmlAttr(c.author_email)}')" aria-label="Profil von ${escapeHtmlAttr(authorName)} öffnen" style="background: transparent; border: none; padding: 0; border-radius: 50%; cursor: pointer; flex-shrink: 0;">
          <img src="${authorAvatar}" style="width: 28px; height: 28px; border-radius: 50%; object-fit: cover; border: 1px solid var(--primary); display: block;" alt="Avatar von ${escapeHtmlAttr(authorName)}">
        </button>
        <div style="display: flex; flex-direction: column; gap: 2px; flex: 1;">
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap;">
            <div style="display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <button type="button" onclick="document.getElementById('comments-modal').classList.add('hidden'); window.openPublicProfile('${escapeHtmlAttr(c.author_email)}')" style="background: transparent; border: none; padding: 0; font-size: 12px; font-weight: 800; color: var(--primary-text); cursor: pointer; text-align: left;">${escapeHtmlText(authorName)}</button>
              ${staffBadge}
            </div>
            <div style="display: inline-flex; align-items: center; gap: 6px;">
              <span style="font-size: 10px; color: var(--text-muted);">${new Date(c.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              <button type="button" class="mod-report-inline-btn mod-report-comment-btn" aria-label="Kommentar melden" title="Kommentar melden">🚩</button>
            </div>
          </div>
          <p style="font-size: 12px; color: var(--text); margin: 0; word-break: break-word;">${parseHashtagsInText(c.comment_text)}</p>
        </div>
      `;
      const reportBtn = commentItem.querySelector('.mod-report-comment-btn');
      if (reportBtn) {
        reportBtn.addEventListener('click', () => {
          document.getElementById('comments-modal')?.classList.add('hidden');
          openContentReportModal({ targetType: 'comment', targetId: c.id, postId, authorEmail: c.author_email, contentPreview: c.comment_text || '' });
        });
      }
      listContainer.appendChild(commentItem);
    }
  } catch (err) {
    console.error('Fehler beim Laden der Kommentare:', err);
    if (isNetworkError(err)) renderOfflineBanner(true);
    listContainer.innerHTML = `<div style="text-align: center; padding: 20px; color: #ef4444; font-size: 12px;">Kommentare konnten nicht geladen werden.<br><button type="button" onclick="window.openCommentsModal('${escapeHtmlAttr(postId)}')" class="btn btn-secondary btn-sm" style="margin-top: 8px;">Erneut versuchen 🔄</button></div>`;
  }
}

window.submitNewComment = async function() {
  if (!state.currentUserEmail) { alert('Bitte logge dich ein, um zu kommentieren.'); return; }
  if (!activeCommentPostId) return;
  if (!isDeviceOnline()) { renderOfflineBanner(true); alert('Du bist aktuell offline. Dein Kommentar konnte nicht gesendet werden.'); return; }
  const input = document.getElementById('new-comment-input');
  if (!input || input.disabled || !input.value.trim()) return;
  const text = input.value.trim();
  if (!validateInputOrAlert(text)) return;
  try {
    const { error } = await _supabase.from('comments').insert([{
      id: crypto.randomUUID(), post_id: activeCommentPostId, author_email: state.currentUserEmail, comment_text: text, created_at: new Date().toISOString()
    }]);
    if (error) throw error;
    try {
      const { data: postOwner } = await _supabase.from('media_posts').select('author_email').eq('id', activeCommentPostId).maybeSingle();
      if (postOwner?.author_email) {
        await sendInteractionPush({ type: 'comment', recipientEmail: postOwner.author_email, actorEmail: state.currentUserEmail, postId: activeCommentPostId, previewText: text });
      }
    } catch (_notifErr) {}
    input.value = '';
    await loadCommentsForPost(activeCommentPostId);
    const { count } = await _supabase.from('comments').select('*', { count: 'exact', head: true }).eq('post_id', activeCommentPostId);
    const commentCountEl = document.getElementById(`comment-count-${activeCommentPostId}`);
    if (commentCountEl) {
      commentCountEl.textContent = `${count || 0} 💬`;
      commentCountEl.setAttribute('aria-label', `Kommentare öffnen, aktuell ${count || 0} Kommentare`);
    }
  } catch (err) {
    if (isNetworkError(err)) { renderOfflineBanner(true); alert('Netzwerkverbindung verloren. Bitte versuche es gleich erneut.'); }
    else alert('Fehler beim Senden des Kommentars: ' + err.message);
  }
};

function createCommentsModal() {
  const modalDiv = document.createElement('div');
  modalDiv.id = 'comments-modal';
  modalDiv.className = 'hidden';
  modalDiv.style.cssText = 'position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.8); z-index: 9999; display: flex; justify-content: center; align-items: center; backdrop-filter: blur(5px);';
  modalDiv.innerHTML = `
    <div style="background: var(--card); border: 1px solid var(--cyber-border-neon); width: 90%; max-width: 450px; height: 80vh; border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; box-shadow: var(--shadow-auth);">
      <div style="padding: 14px 16px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
        <h3 style="font-size: 15px; font-weight: 900; color: var(--text); margin: 0;">Beitrag Kommentare 💬</h3>
        <button type="button" onclick="document.getElementById('comments-modal').classList.add('hidden')" aria-label="Kommentare schließen" style="background: none; border: none; color: var(--text-muted); font-size: 18px; cursor: pointer;">✕</button>
      </div>
      <div id="comments-list-container" style="flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px;"></div>
      <div style="padding: 12px 16px; border-top: 1px solid var(--border); display: flex; gap: 8px; background: var(--surface-subtle);">
        <input type="text" id="new-comment-input" placeholder="Schreibe einen Kommentar..." aria-label="Kommentar eingeben" style="flex: 1; background: var(--input-bg); border: 1px solid var(--border); padding: 10px 14px; border-radius: 25px; color: var(--text); font-size: 12px; outline: none; margin: 0;">
        <button type="button" onclick="window.submitNewComment()" class="btn" style="width: auto; padding: 8px 16px; font-size: 12px; font-weight: 800; background: var(--gradient-main); margin: 0;">Senden</button>
      </div>
    </div>
  `;
  document.body.appendChild(modalDiv);
  return modalDiv;
}

function createInfoModal() {
  const modalDiv = document.createElement('div');
  modalDiv.id = 'dynamic-info-modal';
  modalDiv.className = 'hidden';
  modalDiv.style.cssText = 'position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.8); z-index: 9999; display: flex; justify-content: center; align-items: center; backdrop-filter: blur(5px);';
  modalDiv.innerHTML = `
    <div style="background: var(--card); border: 1px solid var(--cyber-border-neon); width: 90%; max-width: 400px; max-height: 70vh; border-radius: 16px; display: flex; flex-direction: column; overflow: hidden;">
      <div style="padding: 14px 16px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
        <h3 id="dynamic-modal-title" style="font-size: 14px; font-weight: 900; color: var(--text); margin: 0;">Info</h3>
        <button type="button" onclick="document.getElementById('dynamic-info-modal').classList.add('hidden')" aria-label="Info-Fenster schließen" style="background: none; border: none; color: var(--text-muted); font-size: 18px; cursor: pointer;">✕</button>
      </div>
      <div id="dynamic-modal-content" style="flex: 1; overflow-y: auto; padding: 16px;"></div>
    </div>
  `;
  document.body.appendChild(modalDiv);
  return modalDiv;
}

async function fetchCommentCountsByPostIds(postIds = []) {
  const countsMap = new Map();
  const cleanIds = Array.from(new Set(postIds.map((id) => String(id || '').trim()).filter(Boolean)));
  if (cleanIds.length === 0 || !isDeviceOnline()) return countsMap;
  try {
    const { data, error } = await _supabase.from('comments').select('post_id').in('post_id', cleanIds);
    if (!error && Array.isArray(data)) {
      data.forEach((row) => {
        const pid = row?.post_id ? String(row.post_id).trim() : '';
        if (pid) countsMap.set(pid, (countsMap.get(pid) || 0) + 1);
      });
    }
  } catch (_e) {}
  return countsMap;
}

function calculateEngagementScore(post, commentCountsMap = null) {
  const views = post.views || 0;
  const likes = Array.isArray(post.liked_by) ? post.liked_by.length : 0;
  const commentsCount = commentCountsMap ? (commentCountsMap.get(String(post.id)) || 0) : 0;
  const ageInHours = Math.max(1, (Date.now() - new Date(post.created_at).getTime()) / (1000 * 60 * 60));
  return ((likes * 5) + (commentsCount * 10) + views) / Math.pow(ageInHours + 2, 1.5);
}

function setupFeedObserver() {
  if (observer) observer.disconnect();
  observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      const video = entry.target.querySelector('video');
      const postId = entry.target.dataset.postId;
      if (entry.isIntersecting) {
        if (video) video.play().catch(() => {});
        if (postId && !entry.target.dataset.viewed) {
          entry.target.dataset.viewed = 'true';
          incrementPostView(postId);
        }
      } else if (video) {
        video.pause();
      }
    });
  }, { threshold: 0.65 });
}

async function fetchUsersMapByEmails(emails = []) {
  const usersMap = new Map();
  const cleanEmails = Array.from(new Set(emails.map((e) => String(e || '').trim()).filter(Boolean)));
  if (cleanEmails.length === 0 || !isDeviceOnline()) return usersMap;
  const queryEmails = Array.from(new Set(cleanEmails.flatMap((e) => [e, e.toLowerCase()])));
  try {
    const { data: userRows, error } = await _supabase
      .from('users')
      .select('email, full_name, avatar_url, account_type, is_verified_student, allow_non_student_posts')
      .in('email', queryEmails);
    if (!error && Array.isArray(userRows)) {
      userRows.forEach((u) => { if (u?.email) usersMap.set(String(u.email).trim().toLowerCase(), u); });
    }
  } catch (_e) {}
  return usersMap;
}

async function renderFeedPostsList(feedContainer, postsList, options = {}) {
  const { isOfflineFallback = false, preloadedUsersMap = null, preloadedCommentCounts = null } = options;
  let processedPosts = [...postsList];
  if (activeSearchQuery) {
    processedPosts = processedPosts.filter((p) => {
      const captionText = (p.caption || '').toLowerCase();
      const authorText = (p.author_email || '').toLowerCase();
      return captionText.includes(activeSearchQuery) || authorText.includes(activeSearchQuery);
    });
  }
  const authorEmails = processedPosts.map((p) => p.author_email).filter(Boolean);
  const postIds = processedPosts.map((p) => p.id).filter(Boolean);
  const [followingSet, usersMap, commentCountsMap] = await Promise.all([
    !isOfflineFallback ? fetchMyFollowingSet() : Promise.resolve(new Set()),
    !isOfflineFallback ? (preloadedUsersMap ? Promise.resolve(preloadedUsersMap) : fetchUsersMapByEmails(authorEmails)) : Promise.resolve(new Map()),
    !isOfflineFallback ? (preloadedCommentCounts ? Promise.resolve(preloadedCommentCounts) : fetchCommentCountsByPostIds(postIds)) : Promise.resolve(new Map()),
    !isOfflineFallback ? prefetchStaffBadges(authorEmails) : Promise.resolve()
  ]);

  let hiddenByPrivacyCount = 0;
  processedPosts = processedPosts.filter((post) => {
    const authorEmail = String(post.author_email || '').trim().toLowerCase();
    const authorRow = usersMap.get(authorEmail) || (
      typeof post._authorAllowNonStudentPosts === 'boolean'
        ? {
            email: authorEmail,
            account_type: post._authorAccountType || (authorEmail.endsWith('.ac.at') ? 'student' : 'non_student'),
            is_verified_student: Boolean(post._authorIsVerifiedStudent),
            allow_non_student_posts: post._authorAllowNonStudentPosts
          }
        : null
    );
    const allowed = canViewAuthorPosts(authorRow, authorEmail);
    if (!allowed) hiddenByPrivacyCount += 1;
    return allowed;
  });

  syncFeedNoticeBanners(feedContainer, { isOfflineFallback, showPrivacyNotice: hiddenByPrivacyCount > 0 && !isCurrentUserStudent() });

  if (processedPosts.length === 0) {
    const emptyMsg = hiddenByPrivacyCount > 0 && !isCurrentUserStudent()
      ? escapeHtmlText(getPrivacyLabel('privacyFeedFilteredNotice'))
      : (activeSearchQuery ? `Keine Beiträge für „${escapeHtmlText(activeSearchQuery)}“ gefunden.` : 'Noch keine Beiträge in diesem Feed vorhanden.');
    feedContainer.innerHTML = `<p style="text-align: center; color: var(--text-muted); font-size: 13px; padding: 30px;">${emptyMsg}</p>`;
    appendFeedFeedbackWidget(feedContainer, { filter: state.currentReelFilter || 'foryou', searchQuery: activeSearchQuery });
    return;
  }

  const followLabels = getFollowButtonLabels();
  const totalPosts = processedPosts.length;
  feedContainer.innerHTML = '';
  feedContainer.scrollTop = 0;
  setupFeedObserver();

  processedPosts.forEach((post, index) => {
    const authorEmail = post.author_email || 'student@uni.at';
    const normalizedAuthorEmail = authorEmail.trim().toLowerCase();
    const safeAuthorEmail = escapeHtmlAttr(authorEmail);
    const safePostId = escapeHtmlAttr(post.id);
    const safeMediaUrl = escapeHtmlAttr(post.media_url || '');
    const viewsCount = post.views || 0;
    const likedByList = Array.isArray(post.liked_by) ? post.liked_by : [];
    const likesCount = likedByList.length;
    const commentCount = commentCountsMap.get(String(post.id)) || 0;

    let authorName = authorEmail.split('@')[0];
    let authorAvatar = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150';
    let isAuthorNonStudent = !normalizedAuthorEmail.endsWith('.ac.at');

    const userData = usersMap.get(normalizedAuthorEmail);
    if (userData) {
      if (userData.full_name) authorName = userData.full_name;
      if (userData.avatar_url) authorAvatar = userData.avatar_url;
      isAuthorNonStudent = !(userData.is_verified_student && userData.account_type !== 'non_student');
    }

    const safeAuthorName = escapeHtmlText(authorName);
    const safeAuthorNameAttr = escapeHtmlAttr(authorName);
    const staffBadgeHtml = renderStaffBadgeHtml(authorEmail, { compact: true, clickable: true });
    const communityBadgeHtml = isAuthorNonStudent
      ? `<span class="account-type-badge account-type-badge--compact account-type-badge--community-overlay">${escapeHtmlText(getAccountTypeLabel('badgeNonStudent'))}</span>`
      : '';

    const isOwnPost = Boolean(state.currentUserEmail && state.currentUserEmail.trim().toLowerCase() === normalizedAuthorEmail);
    const isFollowingAuthor = followingSet.has(normalizedAuthorEmail);
    const followBtnHtml = !isOwnPost
      ? `<button type="button" class="inline-follow-btn inline-follow-btn--overlay ${isFollowingAuthor ? 'is-following' : ''}" data-follow-email="${escapeHtmlAttr(normalizedAuthorEmail)}" data-follow-name="${safeAuthorNameAttr}" aria-pressed="${isFollowingAuthor}" aria-label="${isFollowingAuthor ? `${safeAuthorNameAttr} nicht mehr folgen` : `${safeAuthorNameAttr} folgen`}" onclick="event.stopPropagation(); window.handleInlineFollowToggle('${safeAuthorEmail}', this)">${isFollowingAuthor ? followLabels.following : followLabels.follow}</button>`
      : '';

    const slide = document.createElement('div');
    slide.className = 'reel-snap-slide';

    const card = document.createElement('div');
    card.className = 'reel-card';
    card.dataset.postId = post.id;

    const ambientHtml = post.media_type === 'video'
      ? `<div class="reel-card-ambient-backdrop reel-card-ambient-backdrop--video" aria-hidden="true"></div>`
      : `<div class="reel-card-ambient-backdrop" aria-hidden="true"><img class="reel-card-ambient-img" src="${safeMediaUrl}" alt=""></div>`;

    const mediaHtml = post.media_type === 'video'
      ? `<video class="reel-card-media" src="${safeMediaUrl}" loop muted playsinline></video>`
      : `<img class="reel-card-media" src="${safeMediaUrl}" alt="Beitrag von ${safeAuthorName}">`;

    card.innerHTML = `
      ${ambientHtml}
      ${mediaHtml}
      <span class="reel-swipe-hint">${index + 1} / ${totalPosts}</span>
      <div class="reel-card-overlay">
        <div class="reel-card-author-row">
          <button type="button" class="reel-card-author-btn" onclick="window.openPublicProfile('${safeAuthorEmail}')" aria-label="Profil von ${safeAuthorName} öffnen">
            <img class="reel-card-avatar" src="${authorAvatar}" alt="Avatar von ${safeAuthorName}">
            <span class="reel-card-author-name">@${safeAuthorName}</span>
          </button>
          ${communityBadgeHtml}
          ${staffBadgeHtml}
          ${followBtnHtml}
        </div>
        <p class="reel-card-caption">${parseHashtagsInText(post.caption || '')}</p>
        <div class="reel-card-actions">
          <div class="reel-card-actions-group">
            <span id="view-count-${safePostId}" class="reel-action-pill reel-action-pill--views">👁️ ${viewsCount}</span>
            <button type="button" id="comment-count-${safePostId}" class="reel-action-pill reel-action-pill--comments" onclick="window.openCommentsModal('${safePostId}')" aria-label="Kommentare öffnen, aktuell ${commentCount} Kommentare">${commentCount} 💬</button>
            <button type="button" id="like-count-${safePostId}" class="reel-action-pill reel-action-pill--likes" onclick="window.likePost('${safePostId}')" oncontextmenu="event.preventDefault(); window.openLikesModal('${safePostId}');" aria-label="Beitrag liken, aktuell ${likesCount} Likes" title="Klicken zum Liken | Rechtsklick für Liker-Liste">${likesCount} ❤️</button>
            <button type="button" class="mod-report-post-btn" aria-label="Beitrag von ${safeAuthorName} melden" title="Beitrag melden">🚩</button>
          </div>
        </div>
      </div>
    `;

    card.querySelector('.mod-report-post-btn')?.addEventListener('click', () => {
      openContentReportModal({
        targetType: 'post', targetId: post.id, postId: post.id, authorEmail, contentPreview: post.caption || '', mediaUrl: post.media_url || ''
      });
    });

    if (post.media_type === 'video') {
      const videoEl = card.querySelector('video');
      videoEl?.addEventListener('click', () => {
        if (videoEl.paused) videoEl.play().catch(() => {});
        else videoEl.pause();
      });
    }

    const navControls = document.createElement('div');
    navControls.className = 'reel-nav-controls';
    navControls.setAttribute('aria-label', 'Feed-Beitragsnavigation');
    navControls.innerHTML = `
      <button type="button" class="reel-nav-btn reel-nav-prev" ${index === 0 ? 'disabled' : ''} aria-label="Vorheriger Beitrag" title="Vorheriger Beitrag (↑)">▲</button>
      <span class="reel-nav-counter">${index + 1}/${totalPosts}</span>
      <button type="button" class="reel-nav-btn reel-nav-next" aria-label="Nächster Beitrag" title="Nächster Beitrag (↓)">▼</button>
    `;
    navControls.querySelector('.reel-nav-prev')?.addEventListener('click', () => scrollToReelSlide(index - 1));
    navControls.querySelector('.reel-nav-next')?.addEventListener('click', () => scrollToReelSlide(index + 1));

    slide.appendChild(card);
    slide.appendChild(navControls);
    feedContainer.appendChild(slide);
    if (observer) observer.observe(card);
  });

  const feedbackEl = appendFeedFeedbackWidget(feedContainer, { filter: state.currentReelFilter || 'foryou', searchQuery: activeSearchQuery });
  if (!feedbackEl) {
    feedContainer.querySelectorAll('.reel-snap-slide').forEach((slideEl, idx, list) => {
      if (idx === list.length - 1) {
        const nextBtn = slideEl.querySelector('.reel-nav-next');
        if (nextBtn) nextBtn.disabled = true;
      }
    });
  }
}

export async function loadCampusFeed(filter = 'foryou') {
  initFeedSearchControls();
  const searchInput = document.getElementById('feed-search-input');
  if (searchInput && normalizeSearchQuery(searchInput.value) !== activeSearchQuery) activeSearchQuery = normalizeSearchQuery(searchInput.value);
  const feedContainer = document.getElementById('reels-list');
  if (!feedContainer) return;
  ensureActiveSearchBanner();

  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    const cached = readCachedFeedPosts();
    if (cached.length > 0) {
      await renderFeedPostsList(feedContainer, cached, { isOfflineFallback: true });
    } else {
      syncFeedNoticeBanners(feedContainer, { isOfflineFallback: false, showPrivacyNotice: false });
      feedContainer.innerHTML = `
        <div class="offline-fallback-box" style="margin: 16px;">
          <div class="offline-fallback-title">📡 Du bist aktuell offline</div>
          <div class="offline-fallback-desc">Es sind noch keine zwischengespeicherten Beiträge vorhanden. Bitte stelle eine Internetverbindung her.</div>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.retryNetworkSync && window.retryNetworkSync()">Erneut versuchen 🔄</button>
        </div>
      `;
    }
    return;
  }

  syncFeedNoticeBanners(feedContainer, { isOfflineFallback: false, showPrivacyNotice: false });
  feedContainer.innerHTML = '<p style="text-align: center; color: var(--text-muted); font-size: 13px; padding: 30px;">Lade Campus-Feed...</p>';

  try {
    let query = _supabase.from('media_posts').select('*');
    if (filter === 'following' && state.currentUserEmail) {
      const { data: follows, error: followErr } = await _supabase.from('follows').select('following_email').ilike('follower_email', state.currentUserEmail);
      if (followErr) throw followErr;
      const followingEmails = follows ? follows.map(f => f.following_email).filter(Boolean) : [];
      followingEmails.push(state.currentUserEmail);
      query = query.in('author_email', followingEmails).order('created_at', { ascending: false }).limit(50);
    } else if (filter === 'discover') {
      query = query.order('created_at', { ascending: false }).limit(20);
    } else {
      query = query.order('created_at', { ascending: false }).limit(50);
    }

    const { data: posts, error } = await query;
    if (error || !posts) throw error || new Error('Feed-Abfrage fehlgeschlagen');
    renderOfflineBanner(false);

    let processedPosts = [...posts];
    const [preloadedUsersMap, preloadedCommentCounts] = await Promise.all([
      filter !== 'following' ? fetchUsersMapByEmails(processedPosts.map(p => p.author_email).filter(Boolean)) : Promise.resolve(null),
      fetchCommentCountsByPostIds(processedPosts.map(p => p.id).filter(Boolean))
    ]);

    if (filter !== 'following' && preloadedUsersMap) {
      const cacheReady = processedPosts.filter((p) => canViewAuthorPosts(preloadedUsersMap.get(String(p.author_email || '').trim().toLowerCase()) || null, p.author_email)).map((p) => {
        const u = preloadedUsersMap.get(String(p.author_email || '').trim().toLowerCase());
        return u ? { ...p, _authorAccountType: u.account_type, _authorIsVerifiedStudent: u.is_verified_student, _authorAllowNonStudentPosts: u.allow_non_student_posts !== false } : p;
      });
      writeCachedFeedPosts(cacheReady);
    }

    if (filter === 'foryou') {
      processedPosts = processedPosts
        .map((post) => ({ post, score: calculateEngagementScore(post, preloadedCommentCounts) }))
        .sort((a, b) => b.score - a.score)
        .map((item) => item.post);
    }

    await renderFeedPostsList(feedContainer, processedPosts, { isOfflineFallback: false, preloadedUsersMap, preloadedCommentCounts });
  } catch (err) {
    console.error('Fehler beim Laden des Campus-Feeds:', err);
    const offline = isNetworkError(err);
    if (offline) {
      renderOfflineBanner(true);
      const cached = readCachedFeedPosts();
      if (cached.length > 0) { await renderFeedPostsList(feedContainer, cached, { isOfflineFallback: true }); return; }
    }
    feedContainer.innerHTML = `<div style="text-align: center; color: #ef4444; font-size: 13px; padding: 30px;"><div>${offline ? '📡 Netzwerkverlust – Campus-Feed konnte nicht geladen werden.' : 'Fehler beim Laden der Beiträge.'}</div><button type="button" onclick="window.loadCampusFeed('${escapeHtmlAttr(filter)}')" class="btn btn-secondary btn-sm" style="margin-top: 10px;">Erneut versuchen 🔄</button></div>`;
  }
}

export async function loadMyProfilePosts() {
  const grid = document.getElementById('my-profile-posts-grid');
  if (!grid || !state.currentUserEmail) return;
  refreshMyFollowerStats();
  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    const cachedMine = readCachedFeedPosts().filter((p) => (p.author_email || '').toLowerCase() === state.currentUserEmail.toLowerCase());
    if (cachedMine.length === 0) { grid.innerHTML = '<p style="font-size: 11px; color: var(--text-muted);">Offline – eigene Beiträge können aktuell nicht geladen werden.</p>'; return; }
    grid.innerHTML = '';
    cachedMine.forEach((post) => {
      const item = document.createElement('div');
      item.style.cssText = 'position: relative; background: #000; border-radius: 8px; overflow: hidden; border: 1px solid var(--border); display: flex; flex-direction: column;';
      item.innerHTML = post.media_type === 'video'
        ? `<video src="${post.media_url}" muted style="width: 100%; height: 110px; object-fit: cover;"></video>`
        : `<img src="${post.media_url}" style="width: 100%; height: 110px; object-fit: cover;" alt="Eigener Beitrag">`;
      grid.appendChild(item);
    });
    return;
  }

  grid.innerHTML = '<p style="font-size: 11px; color: var(--text-muted);">Lade deine Beiträge...</p>';
  try {
    const { data: posts, error } = await _supabase.from('media_posts').select('*').eq('author_email', state.currentUserEmail).order('created_at', { ascending: false });
    if (error) throw error;
    if (!posts || posts.length === 0) { grid.innerHTML = '<p style="font-size: 11px; color: var(--text-muted);">Noch keine Beiträge hochgeladen.</p>'; return; }
    const commentCountsMap = await fetchCommentCountsByPostIds(posts.map((p) => p.id).filter(Boolean));
    grid.innerHTML = '';
    posts.forEach((post) => {
      const item = document.createElement('div');
      item.style.cssText = 'position: relative; background: #000; border-radius: 8px; overflow: hidden; border: 1px solid var(--border); display: flex; flex-direction: column;';
      item.innerHTML = post.media_type === 'video'
        ? `<video src="${post.media_url}" muted style="width: 100%; height: 110px; object-fit: cover;"></video>`
        : `<img src="${post.media_url}" style="width: 100%; height: 110px; object-fit: cover;" alt="Eigener Beitrag">`;
      const views = post.views || 0;
      const likes = Array.isArray(post.liked_by) ? post.liked_by.length : 0;
      const safePostId = escapeHtmlAttr(post.id);
      const commentsCount = commentCountsMap.get(String(post.id)) || 0;
      item.innerHTML += `
        <div style="padding: 6px; font-size: 9px; color: var(--text-muted); display: flex; justify-content: space-between; align-items: center;">
          <span>👁️ ${views}</span>
          <button type="button" style="background: transparent; border: none; padding: 0; font-size: 9px; cursor: pointer; color: #818cf8;" onclick="window.openCommentsModal('${safePostId}')">💬 ${commentsCount}</button>
          <button type="button" style="background: transparent; border: none; padding: 0; font-size: 9px; cursor: pointer; color: #ec4899;" onclick="window.openLikesModal('${safePostId}')">❤️ ${likes}</button>
        </div>
      `;
      grid.appendChild(item);
    });
  } catch (err) {
    if (isNetworkError(err)) renderOfflineBanner(true);
    grid.innerHTML = '<p style="font-size: 11px; color: #ef4444;">Fehler beim Laden deiner Beiträge.</p>';
  }
}

function getOrCreatePublicStaffBadgeContainer(badgeContainer) {
  let staffContainer = document.getElementById('pub-profile-staff-badge-container');
  if (!staffContainer && badgeContainer && badgeContainer.parentElement) {
    staffContainer = document.createElement('div');
    staffContainer.id = 'pub-profile-staff-badge-container';
    staffContainer.style.marginTop = '4px';
    badgeContainer.insertAdjacentElement('afterend', staffContainer);
  }
  return staffContainer;
}

function getQrButtonLabelText() {
  try {
    const lang = (localStorage.getItem('pure_logic_lang') || localStorage.getItem('lang') || 'de').toLowerCase();
    const label = window.translations?.[lang]?.qrOpenCardBtn || window.translations?.de?.qrOpenCardBtn;
    if (label) return label;
  } catch (_e) {}
  return '🪪 QR-Visitenkarte';
}

function renderPublicQrCardButton(parentNode, targetEmail) {
  if (!parentNode || !targetEmail) return;
  let qrContainer = document.getElementById('pub-profile-qr-container');
  if (!qrContainer) {
    qrContainer = document.createElement('div');
    qrContainer.id = 'pub-profile-qr-container';
    qrContainer.style.cssText = 'margin-top: 6px;';
    parentNode.appendChild(qrContainer);
  }
  qrContainer.innerHTML = `<button type="button" onclick="if(window.openQrBusinessCardModal) window.openQrBusinessCardModal('${escapeHtmlAttr(targetEmail)}')" class="btn btn-secondary btn-sm" style="padding: 5px 12px; font-size: 11px; font-weight: 800;">${escapeHtmlText(getQrButtonLabelText())}</button>`;
}

window.openPublicProfile = async function(email) {
  if (!email) return;
  const modal = document.getElementById('public-profile-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  const avatar = document.getElementById('pub-profile-avatar');
  const fullname = document.getElementById('pub-profile-fullname');
  const handle = document.getElementById('pub-profile-handle');
  const uni = document.getElementById('pub-profile-uni');
  const score = document.getElementById('pub-profile-score');
  const bio = document.getElementById('pub-profile-bio');
  const badgeContainer = document.getElementById('pub-profile-badge-container');
  const pubStaffContainer = getOrCreatePublicStaffBadgeContainer(badgeContainer);
  const postsGrid = document.getElementById('pub-profile-posts-grid');
  if (pubStaffContainer) pubStaffContainer.innerHTML = renderStaffBadgeHtml(email, { compact: false, showDetails: true, clickable: true });
  let followBtnContainer = document.getElementById('pub-profile-follow-container');
  if (!followBtnContainer && fullname && fullname.parentNode) {
    followBtnContainer = document.createElement('div');
    followBtnContainer.id = 'pub-profile-follow-container';
    followBtnContainer.style.cssText = 'margin-top: 8px;';
    fullname.parentNode.appendChild(followBtnContainer);
  }
  if (fullname && fullname.parentNode) renderPublicQrCardButton(fullname.parentNode, email);
  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    if (fullname) fullname.textContent = email.split('@')[0];
    if (handle) handle.textContent = '@' + email.split('@')[0];
    if (bio) bio.textContent = 'Offline – Profildetails können ohne Internetverbindung nicht abgerufen werden.';
    if (postsGrid) postsGrid.innerHTML = '<p style="font-size: 11px; color: var(--text-muted); grid-column: span 3;">Offline – Beiträge nicht verfügbar.</p>';
    loadPublicStoryHighlights(email);
    return;
  }
  if (fullname) fullname.textContent = 'Lädt...';
  if (postsGrid) postsGrid.innerHTML = '<p style="font-size: 11px; color: var(--text-muted);">Lade Beiträge...</p>';
  const safeTargetEmail = escapeHtmlAttr(email);
  const normalizedTarget = String(email || '').trim().toLowerCase();
  const isOwnProfile = Boolean(state.currentUserEmail && state.currentUserEmail.trim().toLowerCase() === normalizedTarget);
  const followLabels = getFollowButtonLabels();

  try {
    if (followBtnContainer && !isOwnProfile) {
      let isFollowing = false;
      if (state.currentUserEmail) {
        const { data: existingFollow } = await _supabase.from('follows').select('id').ilike('follower_email', state.currentUserEmail).ilike('following_email', email).maybeSingle();
        isFollowing = !!existingFollow;
      }
      followBtnContainer.innerHTML = `<button type="button" class="inline-follow-btn inline-follow-btn--profile ${isFollowing ? 'is-following' : ''}" data-follow-email="${escapeHtmlAttr(normalizedTarget)}" data-follow-name="${escapeHtmlAttr(email.split('@')[0])}" aria-pressed="${isFollowing}" onclick="window.handleInlineFollowToggle('${safeTargetEmail}', this)">${isFollowing ? followLabels.following : followLabels.follow}</button>`;
    } else if (followBtnContainer) {
      followBtnContainer.innerHTML = '';
    }

    const { data: userData } = await _supabase.from('users').select('*').eq('email', email).single();
    if (userData) {
      cacheStaffMeta(email, userData);
      const isStudent = Boolean(userData.is_verified_student && userData.account_type !== 'non_student');
      if (avatar) avatar.src = userData.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150';
      if (fullname) fullname.textContent = userData.full_name || email.split('@')[0];
      if (handle) handle.textContent = '@' + (userData.username || email.split('@')[0]);
      if (uni) uni.textContent = isStudent ? (userData.university || 'Universität Wien') : (userData.university || getAccountTypeLabel('uniCommunityLabel'));
      if (score) score.textContent = `${userData.logic_score || 0} P`;
      if (bio) bio.textContent = userData.bio || 'Keine Bio hinterlegt.';
      const followBtnInProfile = followBtnContainer?.querySelector('[data-follow-email]');
      if (followBtnInProfile && userData.full_name) followBtnInProfile.setAttribute('data-follow-name', userData.full_name);
      if (badgeContainer) {
        badgeContainer.innerHTML = isStudent
          ? `<span class="account-type-badge account-type-badge--student">${escapeHtmlText(getAccountTypeLabel('badgeVerifiedStudent'))}</span>`
          : `<span class="account-type-badge account-type-badge--community">${escapeHtmlText(getAccountTypeLabel('badgeNonStudent'))}</span>`;
      }
      if (pubStaffContainer) pubStaffContainer.innerHTML = userData.is_staff_verified ? renderStaffBadgeHtml(userData, { compact: false, showDetails: true, clickable: true }) : '';
    } else {
      if (fullname) fullname.textContent = email.split('@')[0];
      if (handle) handle.textContent = '@' + email.split('@')[0];
      if (bio) bio.textContent = 'Kein Profil in der Datenbank gefunden.';
      if (pubStaffContainer) pubStaffContainer.innerHTML = '';
    }

    await loadPublicStoryHighlights(email);
    const visibility = await checkAuthorPostVisibility(email, userData || null);
    if (!visibility.allowed) {
      if (postsGrid) postsGrid.innerHTML = `<p style="font-size: 11px; color: var(--text-muted); grid-column: span 3;">${escapeHtmlText(visibility.noticeText || getPrivacyLabel('privacyPostsHiddenProfileNotice'))}</p>`;
      return;
    }

    const { data: userPosts } = await _supabase.from('media_posts').select('*').eq('author_email', email).order('created_at', { ascending: false });
    if (postsGrid) {
      if (!userPosts || userPosts.length === 0) {
        postsGrid.innerHTML = '<p style="font-size: 11px; color: var(--text-muted); grid-column: span 3;">Keine Beiträge vorhanden.</p>';
      } else {
        postsGrid.innerHTML = '';
        userPosts.forEach((post) => {
          const postBtn = document.createElement('button');
          postBtn.type = 'button';
          postBtn.style.cssText = 'background: #000; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; height: 90px; padding: 0; cursor: pointer; display: block; width: 100%;';
          postBtn.setAttribute('aria-label', 'Beitrag und Kommentare ansehen');
          postBtn.onclick = () => { document.getElementById('public-profile-modal').classList.add('hidden'); window.openCommentsModal(post.id); };
          postBtn.innerHTML = post.media_type === 'video'
            ? `<video src="${post.media_url}" muted style="width: 100%; height: 100%; object-fit: cover;"></video>`
            : `<img src="${post.media_url}" style="width: 100%; height: 100%; object-fit: cover;" alt="Beitragsbild">`;
          postsGrid.appendChild(postBtn);
        });
      }
    }
  } catch (err) {
    console.error('Fehler beim Laden des öffentlichen Profils:', err);
    if (isNetworkError(err)) renderOfflineBanner(true);
    if (fullname) fullname.textContent = email.split('@')[0];
    if (bio) bio.textContent = 'Profil konnte aufgrund eines Netzwerkfehlers nicht geladen werden.';
    if (postsGrid) postsGrid.innerHTML = '<p style="font-size: 11px; color: #ef4444; grid-column: span 3;">Verbindungsfehler beim Laden.</p>';
  }
};

window.handleInlineFollowToggle = async function(targetEmail, triggerButton = null, options = {}) {
  const cleanTarget = String(targetEmail || '').trim();
  if (!cleanTarget) return false;
  if (!state.currentUserEmail) { alert('Bitte logge dich ein, um anderen Nutzern zu folgen.'); return false; }
  if (state.currentUserEmail.trim().toLowerCase() === cleanTarget.toLowerCase()) return false;
  if (!isDeviceOnline()) { renderOfflineBanner(true); alert('Keine Internetverbindung. Folgen/Entfolgen ist im Offline-Modus nicht möglich.'); return false; }
  if (triggerButton && triggerButton.dataset.followBusy === '1') return false;
  if (triggerButton) { triggerButton.dataset.followBusy = '1'; triggerButton.disabled = true; }
  try {
    const { data: existing, error: selErr } = await _supabase.from('follows').select('id').ilike('follower_email', state.currentUserEmail).ilike('following_email', cleanTarget).maybeSingle();
    if (selErr) throw selErr;
    let nextFollowingState = false;
    if (existing) {
      const { error: delErr } = await _supabase.from('follows').delete().ilike('follower_email', state.currentUserEmail).ilike('following_email', cleanTarget);
      if (delErr) throw delErr;
      nextFollowingState = false;
    } else {
      const { error: insErr } = await _supabase.from('follows').insert([{ id: crypto.randomUUID(), follower_email: state.currentUserEmail, following_email: cleanTarget, created_at: new Date().toISOString() }]);
      if (insErr) throw insErr;
      nextFollowingState = true;
      await sendInteractionPush({ type: 'follow', recipientEmail: cleanTarget, actorEmail: state.currentUserEmail });
    }
    syncAllFollowButtonsUi(cleanTarget, nextFollowingState);
    refreshMyFollowerStats();
    if (state.currentReelFilter === 'following' && !options.skipFollowingReload) {
      const reelsTab = document.getElementById('tab-reels');
      if (reelsTab && !reelsTab.classList.contains('hidden')) loadCampusFeed('following');
    }
    return nextFollowingState;
  } catch (err) {
    console.error('Fehler beim Follow-Wechsel:', err);
    if (isNetworkError(err)) { renderOfflineBanner(true); alert('Netzwerkverlust beim Aktualisieren der Follow-Anfrage.'); }
    else alert('Fehler: ' + err.message);
    return false;
  } finally {
    if (triggerButton) { delete triggerButton.dataset.followBusy; triggerButton.disabled = false; }
  }
};

window.toggleFollowUser = async function(targetEmail, options = {}) { return window.handleInlineFollowToggle(targetEmail, null, options); };
window.closePublicProfileModal = function() { document.getElementById('public-profile-modal')?.classList.add('hidden'); };

export function setReelFilter(filterType) {
  state.currentReelFilter = filterType;
  document.querySelectorAll('.feed-filter-bar .feed-subtab-btn').forEach((btn) => {
    if (btn.id === 'feed-search-toggle-btn') return;
    btn.classList.remove('active');
    btn.setAttribute('aria-selected', 'false');
    if (btn.id !== 'subtab-live') btn.style.color = 'var(--text-muted)';
  });
  if (filterType === 'foryou') {
    const el = document.getElementById('subtab-foryou');
    if (el) { el.classList.add('active'); el.setAttribute('aria-selected', 'true'); el.style.color = 'var(--primary)'; }
  } else if (filterType === 'discover') {
    const el = document.getElementById('subtab-discover');
    if (el) { el.classList.add('active'); el.setAttribute('aria-selected', 'true'); el.style.color = 'var(--primary)'; }
  } else if (filterType === 'following') {
    const el = document.getElementById('subtab-following');
    if (el) { el.classList.add('active'); el.setAttribute('aria-selected', 'true'); el.style.color = 'var(--primary)'; }
  }
  loadCampusFeed(filterType);
}

export function setFilter(element, category) {
  document.querySelectorAll('#filter-group .cat-pill').forEach(p => p.classList.remove('active'));
  element.classList.add('active');
}

document.addEventListener('DOMContentLoaded', () => { initFeedSearchControls(); });

window.openUploadModal = openUploadModal;
window.closeMediaUploadModal = closeMediaUploadModal;
window.handleMediaSelection = handleMediaSelection;
window.uploadTrimmedMedia = uploadTrimmedMedia;
window.loadCampusFeed = loadCampusFeed;
window.loadMyProfilePosts = loadMyProfilePosts;
window.setReelFilter = setReelFilter;
window.setFilter = setFilter;
window.claimActiveDrop = claimActiveDrop;
window.initFeedSearchControls = initFeedSearchControls;
window.toggleFeedSearchBar = toggleFeedSearchBar;