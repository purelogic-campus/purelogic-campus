// js/features/privacy-settings.js - Datenschutz-Einstellungen für Studierende (Punkt 50 & 51)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { getPrivacyLabel } from './privacy-settings-i18n.js';

const uiState = {
  saving: false,
  statusText: '',
  statusType: 'info'
};

function isDeviceOnline() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isStudentUserRecord(userRow, fallbackEmail = '') {
  if (userRow) {
    if (userRow.account_type === 'non_student') return false;
    if (userRow.account_type === 'student' || userRow.is_verified_student) return true;
  }
  const email = String(userRow?.email || fallbackEmail || '').trim().toLowerCase();
  return email.endsWith('.ac.at');
}

export function isCurrentUserStudent() {
  if (state.accountType === 'non_student') return false;
  if (state.accountType === 'student' || state.isVerifiedStudent) return true;
  return String(state.currentUserEmail || '').trim().toLowerCase().endsWith('.ac.at');
}

function isCurrentUserAdmin() {
  const email = String(state.currentUserEmail || '').trim().toLowerCase();
  return Boolean(state.isAdminUser || email === 'office@pure-logic.at' || email.includes('admin'));
}

function ensurePrivacyBoxContainer() {
  let box = document.getElementById('profile-privacy-settings-box');
  if (box) return box;

  const profileTab = document.getElementById('tab-profile');
  const activityFeed = document.getElementById('profile-activity-feed');
  if (!profileTab) return null;

  box = document.createElement('section');
  box.id = 'profile-privacy-settings-box';
  box.className = 'container-box hidden';
  box.style.cssText = 'margin-bottom: 12px; max-width: 600px;';

  if (activityFeed && activityFeed.parentElement) activityFeed.parentElement.insertBefore(box, activityFeed);
  else profileTab.appendChild(box);
  return box;
}

export function renderMyPrivacySettingsBox() {
  const box = ensurePrivacyBoxContainer();
  if (!box) return;

  if (!state.currentUserEmail || !isCurrentUserStudent()) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  box.classList.remove('hidden');
  const allowContact = state.allowNonStudentContact !== false;
  const allowPosts = state.allowNonStudentPosts !== false;
  const contactPillClass = allowContact ? 'is-allowed' : 'is-blocked';
  const postsPillClass = allowPosts ? 'is-allowed' : 'is-blocked';
  const contactPillText = getPrivacyLabel(allowContact ? 'privacyStatusAllowed' : 'privacyStatusBlocked');
  const postsPillText = getPrivacyLabel(allowPosts ? 'privacyStatusAllowed' : 'privacyStatusBlocked');
  const feedbackClass = uiState.statusType === 'error'
    ? 'is-error'
    : (uiState.statusType === 'success' ? 'is-success' : 'is-info');

  box.innerHTML = `
    <div class="privacy-settings-header">
      <div>
        <h4 class="privacy-settings-title">${escapeHtml(getPrivacyLabel('privacyCardTitle'))}</h4>
        <p class="privacy-settings-subtitle">${escapeHtml(getPrivacyLabel('privacyCardSubtitle'))}</p>
      </div>
    </div>

    <div class="privacy-setting-row">
      <div class="privacy-setting-copy">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <label for="privacy-allow-non-student-contact" class="privacy-setting-label">${escapeHtml(getPrivacyLabel('privacyContactLabel'))}</label>
          <span class="privacy-status-pill ${contactPillClass}">${escapeHtml(contactPillText)}</span>
        </div>
        <p class="privacy-setting-desc">${escapeHtml(getPrivacyLabel('privacyContactDesc'))}</p>
      </div>
      <label class="privacy-switch" aria-label="${escapeHtml(getPrivacyLabel('privacyContactLabel'))}">
        <input type="checkbox" id="privacy-allow-non-student-contact" role="switch" ${allowContact ? 'checked' : ''} ${uiState.saving ? 'disabled' : ''}>
        <span class="privacy-switch-slider" aria-hidden="true"></span>
      </label>
    </div>

    <div class="privacy-setting-row" style="margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border);">
      <div class="privacy-setting-copy">
        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <label for="privacy-allow-non-student-posts" class="privacy-setting-label">${escapeHtml(getPrivacyLabel('privacyPostsLabel'))}</label>
          <span class="privacy-status-pill ${postsPillClass}">${escapeHtml(postsPillText)}</span>
        </div>
        <p class="privacy-setting-desc">${escapeHtml(getPrivacyLabel('privacyPostsDesc'))}</p>
      </div>
      <label class="privacy-switch" aria-label="${escapeHtml(getPrivacyLabel('privacyPostsLabel'))}">
        <input type="checkbox" id="privacy-allow-non-student-posts" role="switch" ${allowPosts ? 'checked' : ''} ${uiState.saving ? 'disabled' : ''}>
        <span class="privacy-switch-slider" aria-hidden="true"></span>
      </label>
    </div>

    ${uiState.statusText ? `<div id="privacy-settings-status" class="privacy-feedback-box ${feedbackClass}" role="status" aria-live="polite">${escapeHtml(uiState.statusText)}</div>` : ''}
  `;

  const contactToggleEl = box.querySelector('#privacy-allow-non-student-contact');
  contactToggleEl?.addEventListener('change', () => {
    updatePrivacyColumn('allow_non_student_contact', Boolean(contactToggleEl.checked));
  });

  const postsToggleEl = box.querySelector('#privacy-allow-non-student-posts');
  postsToggleEl?.addEventListener('change', () => {
    updatePrivacyColumn('allow_non_student_posts', Boolean(postsToggleEl.checked));
  });
}

async function updatePrivacyColumn(columnName, nextAllowed) {
  if (uiState.saving || !state.currentUserEmail) return;

  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    uiState.statusText = getPrivacyLabel('privacyOfflineError');
    uiState.statusType = 'error';
    renderMyPrivacySettingsBox();
    return;
  }

  uiState.saving = true;
  uiState.statusText = getPrivacyLabel('privacySaving');
  uiState.statusType = 'info';
  renderMyPrivacySettingsBox();

  try {
    const { error } = await _supabase
      .from('users')
      .update({ [columnName]: Boolean(nextAllowed) })
      .ilike('email', state.currentUserEmail);

    if (error) throw error;

    if (columnName === 'allow_non_student_contact') {
      state.allowNonStudentContact = Boolean(nextAllowed);
      uiState.statusText = getPrivacyLabel(nextAllowed ? 'privacySavedAllowed' : 'privacySavedBlocked');
    } else {
      state.allowNonStudentPosts = Boolean(nextAllowed);
      uiState.statusText = getPrivacyLabel(nextAllowed ? 'privacyPostsSavedAllowed' : 'privacyPostsSavedBlocked');
    }
    uiState.statusType = 'success';
  } catch (err) {
    console.error('Fehler beim Speichern der Datenschutz-Einstellung:', err);
    if (isNetworkError(err)) {
      renderOfflineBanner(true);
      uiState.statusText = getPrivacyLabel('privacyOfflineError');
    } else {
      uiState.statusText = err?.message || getPrivacyLabel('privacySaveError');
    }
    uiState.statusType = 'error';
  } finally {
    uiState.saving = false;
    renderMyPrivacySettingsBox();
  }
}

export async function loadMyPrivacySettings(userRow = null) {
  if (!state.currentUserEmail) {
    state.allowNonStudentContact = true;
    state.allowNonStudentPosts = true;
    renderMyPrivacySettingsBox();
    return;
  }

  if (
    userRow &&
    typeof userRow.allow_non_student_contact === 'boolean' &&
    typeof userRow.allow_non_student_posts === 'boolean'
  ) {
    state.allowNonStudentContact = userRow.allow_non_student_contact;
    state.allowNonStudentPosts = userRow.allow_non_student_posts;
    renderMyPrivacySettingsBox();
    return;
  }

  if (!isDeviceOnline()) {
    renderMyPrivacySettingsBox();
    return;
  }

  try {
    const { data, error } = await _supabase
      .from('users')
      .select('account_type, is_verified_student, allow_non_student_contact, allow_non_student_posts')
      .ilike('email', state.currentUserEmail)
      .maybeSingle();

    if (!error && data) {
      const isStudent = isStudentUserRecord(data, state.currentUserEmail);
      state.isVerifiedStudent = isStudent;
      state.accountType = isStudent ? 'student' : 'non_student';
      state.allowNonStudentContact = data.allow_non_student_contact !== false;
      state.allowNonStudentPosts = data.allow_non_student_posts !== false;
    }
  } catch (_e) {}

  renderMyPrivacySettingsBox();
}

/**
 * Prüft für Punkt 50, ob senderEmail recipientEmail per Direktnachricht kontaktieren darf.
 */
export async function checkDirectContactPermission(senderEmail, recipientEmail) {
  const senderLower = String(senderEmail || '').trim().toLowerCase();
  const recipientLower = String(recipientEmail || '').trim().toLowerCase();

  if (!senderLower || !recipientLower || senderLower === recipientLower) return { allowed: true };
  if (!isDeviceOnline()) return { allowed: true };

  try {
    const { data: usersRows, error } = await _supabase
      .from('users')
      .select('email, account_type, is_verified_student, allow_non_student_contact')
      .in('email', [senderLower, recipientLower]);

    if (error || !Array.isArray(usersRows)) return { allowed: true };

    const senderRow = usersRows.find((u) => String(u.email || '').trim().toLowerCase() === senderLower) || null;
    const recipientRow = usersRows.find((u) => String(u.email || '').trim().toLowerCase() === recipientLower) || null;

    const senderIsStudent = senderRow ? isStudentUserRecord(senderRow, senderLower) : isCurrentUserStudent();
    const recipientIsStudent = isStudentUserRecord(recipientRow, recipientLower);

    if (!senderIsStudent && recipientIsStudent && recipientRow?.allow_non_student_contact === false) {
      return {
        allowed: false,
        reason: getPrivacyLabel('privacyDmBlockedAlert'),
        bannerText: getPrivacyLabel('privacyDmBlockedBanner')
      };
    }
  } catch (_e) {}

  return { allowed: true };
}

/**
 * Prüft für Punkt 51, ob der aktuelle Nutzer Beiträge eines bestimmten Autors sehen darf.
 */
export function canViewAuthorPosts(authorRow, authorEmail = '') {
  const viewerLower = String(state.currentUserEmail || '').trim().toLowerCase();
  const authorLower = String(authorRow?.email || authorEmail || '').trim().toLowerCase();

  if (!authorLower || viewerLower === authorLower) return true;
  if (isCurrentUserAdmin() || isCurrentUserStudent()) return true;

  if (authorRow && isStudentUserRecord(authorRow, authorLower) && authorRow.allow_non_student_posts === false) {
    return false;
  }
  return true;
}

export async function checkAuthorPostVisibility(authorEmail, authorRowOverride = null) {
  const targetLower = String(authorEmail || '').trim().toLowerCase();
  if (!targetLower) return { allowed: true };
  if (isCurrentUserAdmin() || isCurrentUserStudent()) return { allowed: true };
  if (String(state.currentUserEmail || '').trim().toLowerCase() === targetLower) return { allowed: true };

  if (authorRowOverride && typeof authorRowOverride.allow_non_student_posts === 'boolean') {
    const allowed = canViewAuthorPosts(authorRowOverride, targetLower);
    return allowed ? { allowed: true } : { allowed: false, noticeText: getPrivacyLabel('privacyPostsHiddenProfileNotice') };
  }

  if (!isDeviceOnline()) return { allowed: true };

  try {
    const { data, error } = await _supabase
      .from('users')
      .select('email, account_type, is_verified_student, allow_non_student_posts')
      .ilike('email', targetLower)
      .maybeSingle();

    if (!error && data && !canViewAuthorPosts(data, targetLower)) {
      return { allowed: false, noticeText: getPrivacyLabel('privacyPostsHiddenProfileNotice') };
    }
  } catch (_e) {}

  return { allowed: true };
}

export function refreshPrivacySettingsLanguage() {
  uiState.statusText = '';
  renderMyPrivacySettingsBox();
}

window.loadMyPrivacySettings = loadMyPrivacySettings;
window.renderMyPrivacySettingsBox = renderMyPrivacySettingsBox;
window.refreshPrivacySettingsLanguage = refreshPrivacySettingsLanguage;
window.checkDirectContactPermission = checkDirectContactPermission;
window.canViewAuthorPosts = canViewAuthorPosts;
window.checkAuthorPostVisibility = checkAuthorPostVisibility;