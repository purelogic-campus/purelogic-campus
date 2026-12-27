// js/features/profile.js - Eigenes Profil-Modul mit 3 Unter-Tabs (UX-Punkt 1), Activity-Historie, Story-Highlights, Staff-Verifizierung & Push-Anbindung (Punkt 27, 34 & 35)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import {
  renderActivityHistoryFeed,
  initRealtimePushListeners,
  updatePushStatusUi,
  requestPushPermission,
  syncActivityHistoryFromBackend,
  updateUnreadActivityBadges
} from './notifications.js';
import { loadMyStoryHighlights } from './story-highlights.js';
import { loadMyStaffBadgeStatus } from './staff-verification.js';

const PROFILE_SUBTABS = ['posts', 'tools', 'settings'];
let activeProfileSubTab = 'posts';
let profileVisibilityObserver = null;

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getProfileHostContainer() {
  return (
    document.getElementById('tab-profile') ||
    document.getElementById('profile-section') ||
    document.getElementById('profile-view') ||
    document.querySelector('[data-profile-view]') ||
    null
  );
}

export function switchProfileSubTab(tabKey = 'posts') {
  const nextTab = PROFILE_SUBTABS.includes(tabKey) ? tabKey : 'posts';
  activeProfileSubTab = nextTab;

  document.querySelectorAll('#tab-profile .profile-subtab-btn[data-profile-subtab]').forEach((btn) => {
    const isTarget = btn.getAttribute('data-profile-subtab') === nextTab;
    btn.classList.toggle('active', isTarget);
    btn.setAttribute('aria-selected', String(isTarget));
  });

  PROFILE_SUBTABS.forEach((key) => {
    const panel = document.getElementById(`profile-subpanel-${key}`);
    if (panel) panel.classList.toggle('hidden', key !== nextTab);
  });

  if (nextTab === 'posts' && state.currentUserEmail) loadMyStoryHighlights();
  else if (nextTab === 'tools') mountProfileActivityFeed();
  else if (nextTab === 'settings' && typeof window.renderMyPrivacySettingsBox === 'function') {
    window.renderMyPrivacySettingsBox();
  }

  return nextTab;
}

function bindProfileSubTabKeyboardNav() {
  const tabBar = document.querySelector('#tab-profile .profile-subtabs-bar');
  if (!tabBar || tabBar.dataset.kbBound === '1') return;
  tabBar.dataset.kbBound = '1';

  tabBar.addEventListener('keydown', (event) => {
    const currentBtn = event.target instanceof Element ? event.target.closest('.profile-subtab-btn[data-profile-subtab]') : null;
    if (!currentBtn) return;
    const currentKey = currentBtn.getAttribute('data-profile-subtab') || 'posts';
    const currentIdx = PROFILE_SUBTABS.indexOf(currentKey);
    if (currentIdx === -1) return;

    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = (currentIdx + 1) % PROFILE_SUBTABS.length;
    else if (event.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + PROFILE_SUBTABS.length) % PROFILE_SUBTABS.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = PROFILE_SUBTABS.length - 1;
    if (nextIdx === -1) return;

    event.preventDefault();
    const nextKey = PROFILE_SUBTABS[nextIdx];
    switchProfileSubTab(nextKey);
    document.getElementById(`profile-subtab-btn-${nextKey}`)?.focus();
  });
}

export function mountProfileActivityFeed() {
  const profileHost = getProfileHostContainer();
  const toolsPanel = document.getElementById('profile-subpanel-tools');
  let feedContainer = document.getElementById('profile-activity-feed');

  if (!feedContainer && (toolsPanel || profileHost)) {
    feedContainer = document.createElement('section');
    feedContainer.id = 'profile-activity-feed';
    feedContainer.setAttribute('aria-label', 'Lokale Benachrichtigungs-Historie');
    feedContainer.style.cssText = 'margin-top: 16px; width: 100%; box-sizing: border-box;';
    (toolsPanel || profileHost).appendChild(feedContainer);
  }

  if (feedContainer) renderActivityHistoryFeed(feedContainer);

  updatePushStatusUi();
  updateUnreadActivityBadges();
}

export async function loadProfileData(targetEmail = '') {
  const email = (targetEmail || state.currentUserEmail || '').trim();
  const profileHost = getProfileHostContainer();

  bindProfileSubTabKeyboardNav();
  switchProfileSubTab(activeProfileSubTab);
  mountProfileActivityFeed();

  if (!email) {
    const nameEl = document.getElementById('profile-display-name');
    const emailEl = document.getElementById('profile-email-display');
    if (nameEl) nameEl.textContent = 'Gast';
    if (emailEl) emailEl.textContent = 'Nicht eingeloggt';
    return null;
  }

  initRealtimePushListeners(email);
  await syncActivityHistoryFromBackend(email);
  await loadMyStoryHighlights();
  await loadMyStaffBadgeStatus();

  try {
    const { data: userRow, error } = await _supabase
      .from('users')
      .select('email, full_name, username, university, bio, avatar_url, logic_score')
      .eq('email', email)
      .maybeSingle();

    if (error) {
      console.warn('Profil konnte nicht aus Supabase geladen werden:', error);
      mountProfileActivityFeed();
      return null;
    }

    const displayName = userRow?.full_name || userRow?.username || email.split('@')[0];

    const nameEl = document.getElementById('profile-display-name');
    if (nameEl) nameEl.textContent = displayName;

    const handleEl = document.getElementById('profile-username-display');
    if (handleEl) handleEl.textContent = userRow?.username ? `@${userRow.username}` : `@${email.split('@')[0]}`;

    const emailEl = document.getElementById('profile-email-display');
    if (emailEl) emailEl.textContent = email;

    const uniEl = document.getElementById('profile-university-display');
    if (uniEl && userRow?.university) uniEl.textContent = userRow.university;

    const bioEl = document.getElementById('profile-bio-display');
    if (bioEl) bioEl.textContent = userRow?.bio || 'Noch keine Bio hinterlegt.';

    const scoreEl = document.getElementById('profile-score-display');
    if (scoreEl && typeof userRow?.logic_score === 'number') scoreEl.textContent = `${userRow.logic_score} P`;

    const avatarEl = document.getElementById('profile-avatar-img');
    if (avatarEl && userRow?.avatar_url) avatarEl.src = userRow.avatar_url;

    const feedSection = document.getElementById('profile-activity-feed');
    const toolsContainer = feedSection?.parentElement || document.getElementById('profile-subpanel-tools') || profileHost;

    if (toolsContainer && !document.getElementById('profile-push-controls')) {
      const controlsDiv = document.createElement('div');
      controlsDiv.id = 'profile-push-controls';
      controlsDiv.className = 'container-box';
      controlsDiv.style.cssText = 'margin-bottom: 12px; max-width: 600px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;';
      controlsDiv.innerHTML = `
        <button id="push-permission-btn" type="button" onclick="requestPushPermission()" style="background: rgba(99, 102, 241, 0.22); border: 1px solid rgba(129, 140, 248, 0.45); color: #f8fafc; border-radius: 10px; padding: 7px 12px; font-size: 12px; font-weight: 800; cursor: pointer;">
          🔔 Push aktivieren
        </button>
        <span style="font-size: 11px; color: var(--text-muted);">Konto: ${escapeHtml(email)}</span>
      `;
      if (feedSection && feedSection.parentElement === toolsContainer) toolsContainer.insertBefore(controlsDiv, feedSection);
      else toolsContainer.appendChild(controlsDiv);
      updatePushStatusUi();
    }

    mountProfileActivityFeed();
    return userRow || null;
  } catch (err) {
    console.warn('Fehler beim Laden des Profils:', err);
    mountProfileActivityFeed();
    return null;
  }
}

export async function openProfileView(targetEmail = '') {
  const profileHost = getProfileHostContainer();
  if (profileHost) profileHost.classList.remove('hidden');
  bindProfileSubTabKeyboardNav();
  switchProfileSubTab('posts');
  await loadProfileData(targetEmail);
}

function observeProfileContainerVisibility() {
  const profileHost = getProfileHostContainer();
  if (!profileHost || profileVisibilityObserver) return;

  profileVisibilityObserver = new MutationObserver(() => {
    if (!profileHost.classList.contains('hidden')) {
      bindProfileSubTabKeyboardNav();
      mountProfileActivityFeed();
      if (state.currentUserEmail) {
        syncActivityHistoryFromBackend(state.currentUserEmail);
        loadMyStoryHighlights();
        loadMyStaffBadgeStatus();
      }
    }
  });

  profileVisibilityObserver.observe(profileHost, { attributes: true, attributeFilter: ['class', 'style'] });
}

document.addEventListener('DOMContentLoaded', () => {
  bindProfileSubTabKeyboardNav();
  switchProfileSubTab('posts');
  mountProfileActivityFeed();
  observeProfileContainerVisibility();
  if (state.currentUserEmail) loadProfileData(state.currentUserEmail);
});

document.addEventListener('click', (event) => {
  const clickedProfileTrigger = event.target instanceof Element
    ? event.target.closest('[data-tab="profile"], [onclick*="switchTab(\'profile\')"], #header-profile-btn, #nav-profile, #profile-btn')
    : null;

  if (clickedProfileTrigger) {
    requestAnimationFrame(() => {
      bindProfileSubTabKeyboardNav();
      mountProfileActivityFeed();
      if (state.currentUserEmail) loadProfileData(state.currentUserEmail);
    });
  }
});

window.requestPushPermission = requestPushPermission;
window.mountProfileActivityFeed = mountProfileActivityFeed;
window.loadProfileData = loadProfileData;
window.openProfileView = openProfileView;
window.switchProfileSubTab = switchProfileSubTab;