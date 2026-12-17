// js/features/privacy-settings.js - Datenschutz-Einstellungen für Studierende (Punkt 50)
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

function isCurrentUserStudent() {
  if (state.accountType === 'non_student') return false;
  if (state.accountType === 'student' || state.isVerifiedStudent) return true;
  return String(state.currentUserEmail || '').trim().toLowerCase().endsWith('.ac.at');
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

  if (activityFeed && activityFeed.parentElement) {
    activityFeed.parentElement.insertBefore(box, activityFeed);
  } else {
    profileTab.appendChild(box);
  }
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
  const statusBadgeClass = allowContact ? 'is-allowed' : 'is-blocked';
  const statusBadgeText = getPrivacyLabel(allowContact ? 'privacyStatusAllowed' : 'privacyStatusBlocked');
  const feedbackClass = uiState.statusType === 'error'
    ? 'is-error'
    : (uiState.statusType === 'success' ? 'is-success' : 'is-info');

  box.innerHTML = `
    <div class="privacy-settings-header">
      <div>
        <h4 class="privacy-settings-title">${escapeHtml(getPrivacyLabel('privacyCardTitle'))}</h4>
        <p class="privacy-settings-subtitle">${escapeHtml(getPrivacyLabel('privacyCardSubtitle'))}</p>
      </div>
      <span class="privacy-status-pill ${statusBadgeClass}">${escapeHtml(statusBadgeText)}</span>
    </div>

    <div class="privacy-setting-row">
      <div class="privacy-setting-copy">
        <label for="privacy-allow-non-student-contact" class="privacy-setting-label">${escapeHtml(getPrivacyLabel('privacyContactLabel'))}</label>
        <p class="privacy-setting-desc">${escapeHtml(getPrivacyLabel('privacyContactDesc'))}</p>
      </div>
      <label class="privacy-switch" aria-label="${escapeHtml(getPrivacyLabel('privacyContactLabel'))}">
        <input type="checkbox" id="privacy-allow-non-student-contact" role="switch" ${allowContact ? 'checked' : ''} ${uiState.saving ? 'disabled' : ''}>
        <span class="privacy-switch-slider" aria-hidden="true"></span>
      </label>
    </div>

    ${uiState.statusText ? `<div id="privacy-settings-status" class="privacy-feedback-box ${feedbackClass}" role="status" aria-live="polite">${escapeHtml(uiState.statusText)}</div>` : ''}
  `;

  const toggleEl = box.querySelector('#privacy-allow-non-student-contact');
  toggleEl?.addEventListener('change', () => {
    updateAllowNonStudentContact(Boolean(toggleEl.checked));
  });
}

async function updateAllowNonStudentContact(nextAllowed) {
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
      .update({ allow_non_student_contact: Boolean(nextAllowed) })
      .ilike('email', state.currentUserEmail);

    if (error) throw error;

    state.allowNonStudentContact = Boolean(nextAllowed);
    uiState.statusText = getPrivacyLabel(nextAllowed ? 'privacySavedAllowed' : 'privacySavedBlocked');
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
    renderMyPrivacySettingsBox();
    return;
  }

  if (userRow && typeof userRow.allow_non_student_contact === 'boolean') {
    state.allowNonStudentContact = userRow.allow_non_student_contact;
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
      .select('account_type, is_verified_student, allow_non_student_contact')
      .ilike('email', state.currentUserEmail)
      .maybeSingle();

    if (!error && data) {
      const isStudent = isStudentUserRecord(data, state.currentUserEmail);
      state.isVerifiedStudent = isStudent;
      state.accountType = isStudent ? 'student' : 'non_student';
      state.allowNonStudentContact = data.allow_non_student_contact !== false;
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

  if (!senderLower || !recipientLower || senderLower === recipientLower) {
    return { allowed: true };
  }

  if (!isDeviceOnline()) {
    return { allowed: true };
  }

  try {
    const { data: usersRows, error } = await _supabase
      .from('users')
      .select('email, account_type, is_verified_student, allow_non_student_contact')
      .in('email', [senderLower, recipientLower]);

    if (error || !Array.isArray(usersRows)) {
      return { allowed: true };
    }

    const senderRow = usersRows.find((u) => String(u.email || '').trim().toLowerCase() === senderLower) || null;
    const recipientRow = usersRows.find((u) => String(u.email || '').trim().toLowerCase() === recipientLower) || null;

    const senderIsStudent = senderRow
      ? isStudentUserRecord(senderRow, senderLower)
      : isCurrentUserStudent();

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

export function refreshPrivacySettingsLanguage() {
  uiState.statusText = '';
  renderMyPrivacySettingsBox();
}

window.loadMyPrivacySettings = loadMyPrivacySettings;
window.renderMyPrivacySettingsBox = renderMyPrivacySettingsBox;
window.refreshPrivacySettingsLanguage = refreshPrivacySettingsLanguage;
window.checkDirectContactPermission = checkDirectContactPermission;