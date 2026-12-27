// js/auth.js - Zentrale Authentifizierungs- & Registrierungslogik (Single Source of Truth, Punkt 1/2/8/9/49/64/65/66)
import { _supabase } from './config.js';
import { state, isMasterAdminEmail } from './state.js';
import { safeAsyncAction, renderOfflineBanner } from './network.js';
import { loadCampusFeed, loadMyProfilePosts } from './features/feed.js';
import { loadLiveStreams } from './features/live.js';
import { getAccountTypeLabel } from './features/account-type-i18n.js';
import { recordUserLoginForFeedFeedback, loadFeedFeedbackLoginState, resetFeedFeedbackLoginState } from './features/feed-feedback.js';

let mainAppSessionInitializer = null;
let recoveryPromptActive = false;

export function registerMainAppInitializer(fn) {
  mainAppSessionInitializer = typeof fn === 'function' ? fn : null;
}

function getAuthRedirectUrl() {
  try {
    const { origin, pathname } = window.location;
    if (origin && /^https?:\/\//i.test(origin)) return `${origin}${pathname || '/'}`;
  } catch {}
  return undefined;
}

function isValidEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function getPasswordPolicyErrors(password) {
  const missing = [];
  if (String(password || '').length < 8) missing.push('mindestens 8 Zeichen');
  if (!/\d/.test(String(password || ''))) missing.push('mindestens eine Zahl');
  if (!/[!@#$%^&*(),.?":{}|<>-]/.test(String(password || ''))) missing.push('mindestens ein Sonderzeichen');
  return missing;
}

function resolveAccountMeta(email, meta = {}) {
  const emailLower = String(email || '').trim().toLowerCase();
  const isAcAt = emailLower.endsWith('.ac.at');
  const requestedType = String(meta.account_type || '').toLowerCase();
  const isStudent = isAcAt && requestedType !== 'non_student';
  const accountType = isStudent ? 'student' : 'non_student';
  const university = isStudent
    ? (String(meta.university || '').trim() || 'Universität Wien')
    : 'Community / Nicht-Studierend';
  const fullName = String(meta.full_name || '').trim() || emailLower.split('@')[0];

  return { emailLower, isAcAt, isStudent, accountType, university, fullName };
}

export function showAuthMsg(text, type = 'error') {
  const msgBox = document.getElementById('auth-msg');
  if (!msgBox) return;
  msgBox.textContent = text;
  msgBox.classList.remove('hidden');

  if (type === 'error') {
    msgBox.style.background = 'rgba(239, 68, 68, 0.15)';
    msgBox.style.color = '#ef4444';
    msgBox.style.border = '1px solid rgba(239, 68, 68, 0.3)';
  } else {
    msgBox.style.background = 'rgba(16, 185, 129, 0.15)';
    msgBox.style.color = '#10b981';
    msgBox.style.border = '1px solid rgba(16, 185, 129, 0.3)';
  }
}

export function showRegMsg(text, type = 'error') {
  const msgBox = document.getElementById('reg-msg');
  if (!msgBox) return;
  msgBox.textContent = text;
  msgBox.classList.remove('hidden');

  if (type === 'error') {
    msgBox.style.background = 'rgba(255, 77, 77, 0.1)';
    msgBox.style.color = '#ff4d4d';
    msgBox.style.border = '1px solid rgba(255, 77, 77, 0.2)';
  } else {
    msgBox.style.background = 'rgba(16, 185, 129, 0.1)';
    msgBox.style.color = '#10b981';
    msgBox.style.border = '1px solid rgba(16, 185, 129, 0.2)';
  }
}

export async function resendConfirmationEmail(explicitEmail = '') {
  const targetEmail = (explicitEmail || document.getElementById('reg-email')?.value || document.getElementById('email')?.value || '').trim();
  if (!isValidEmailFormat(targetEmail)) {
    showRegMsg('Bitte gib zuerst eine gültige E-Mail-Adresse ein.', 'error');
    return;
  }
  try {
    const emailRedirectTo = getAuthRedirectUrl();
    const { error } = await _supabase.auth.resend({
      type: 'signup',
      email: targetEmail,
      options: emailRedirectTo ? { emailRedirectTo } : undefined
    });
    if (error) throw error;
    showRegMsg('Bestätigungs-Link wurde erneut an ' + targetEmail + ' gesendet! Bitte prüfe auch deinen Spam-Ordner.', 'success');
  } catch (err) {
    showRegMsg('Erneutes Senden fehlgeschlagen (evtl. E-Mail-Limit in Supabase erreicht): ' + (err?.message || 'Unbekannter Fehler'), 'error');
  }
}

export async function handleLogin() {
  const email = document.getElementById('email')?.value.trim();
  const password = document.getElementById('password')?.value.trim();

  if (!email || !password) {
    showAuthMsg('Bitte E-Mail und Passwort eingeben.', 'error');
    return;
  }

  if (!navigator.onLine) {
    renderOfflineBanner(true);
    showAuthMsg('Keine Internetverbindung. Login aktuell nicht möglich.', 'error');
    return;
  }

  try {
    const { data, error } = await _supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;

    const loggedInEmail = data?.user?.email || email;
    state.currentUserEmail = loggedInEmail;
    await checkAndCreateUserRecord(loggedInEmail, data?.user?.user_metadata || {});
    await recordUserLoginForFeedFeedback(loggedInEmail);
    window.location.reload();
  } catch (err) {
    showAuthMsg('Login-Fehler: ' + (err?.message || 'Unbekannter Fehler'), 'error');
  }
}

export async function submitRegistration() {
  const fullNameInput = document.getElementById('reg-fullname');
  const emailInput = document.getElementById('reg-email');
  const passwordInput = document.getElementById('reg-password');
  const accountTypeInput = document.getElementById('reg-account-type');
  const universitySelect = document.getElementById('reg-university');
  if (!fullNameInput || !emailInput || !passwordInput) return;

  const fullName = fullNameInput.value.trim();
  const email = emailInput.value.trim();
  const password = passwordInput.value.trim();
  const accountType = accountTypeInput?.value === 'non_student' ? 'non_student' : 'student';
  const university = accountType === 'student'
    ? (universitySelect?.value || 'Universität Wien')
    : 'Community / Nicht-Studierend';

  if (!fullName || !email || !password) {
    showRegMsg('Bitte alle Felder ausfüllen.', 'error');
    return;
  }
  if (!isValidEmailFormat(email)) {
    showRegMsg('Bitte gib eine gültige E-Mail-Adresse ein.', 'error');
    return;
  }
  if (accountType === 'student' && !email.toLowerCase().endsWith('.ac.at')) {
    showRegMsg('Für einen Studenten-Account ist eine offizielle Universitäts-E-Mail-Adresse (.ac.at) erforderlich!', 'error');
    return;
  }

  const missingCriteria = getPasswordPolicyErrors(password);
  if (missingCriteria.length > 0) {
    showRegMsg('Dein Passwort erfüllt nicht alle Kriterien. Es fehlt: ' + missingCriteria.join(', ') + '.', 'error');
    return;
  }

  if (!navigator.onLine) {
    renderOfflineBanner(true);
    showRegMsg('Keine Internetverbindung. Bitte verbinde dich erneut, um dich zu registrieren.', 'error');
    return;
  }

  try {
    const resolved = resolveAccountMeta(email, { account_type: accountType, university, full_name: fullName });
    const emailRedirectTo = getAuthRedirectUrl();
    const signUpOptions = {
      data: {
        full_name: resolved.fullName,
        account_type: resolved.accountType,
        university: resolved.university
      }
    };
    if (emailRedirectTo) signUpOptions.emailRedirectTo = emailRedirectTo;

    const { data, error } = await _supabase.auth.signUp({ email, password, options: signUpOptions });
    if (error) throw error;

    // Supabase sendet bei bereits existierenden E-Mails keine Mail und liefert identities: []
    if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      showRegMsg('Diese E-Mail-Adresse ist bereits registriert. Bitte logge dich ein oder nutze „Passwort vergessen?“.', 'error');
      return;
    }

    if (data?.user?.email && data?.session) {
      const activeEmail = data.user.email;
      state.currentUserEmail = activeEmail;
      await checkAndCreateUserRecord(activeEmail, {
        account_type: resolved.accountType,
        university: resolved.university,
        full_name: resolved.fullName
      });
      await recordUserLoginForFeedFeedback(activeEmail);
      showRegMsg(
        accountType === 'student'
          ? 'Studenten-Account erstellt! Du wirst direkt angemeldet... 🚀'
          : 'Community-Account erstellt! Du wirst direkt angemeldet... 🚀',
        'success'
      );
      setTimeout(() => {
        if (typeof window.closeRegisterModal === 'function') window.closeRegisterModal();
        else document.getElementById('register-modal')?.classList.add('hidden');
        initMainApp();
      }, 1000);
      return;
    }

    const msg = accountType === 'student'
      ? 'Studenten-Account erstellt! Bitte bestätige deine .ac.at-E-Mail-Adresse im Postfach (auch Spam-Ordner prüfen).'
      : 'Community-Account erstellt! Bitte bestätige den Link in deinem E-Mail-Postfach (auch Spam-Ordner prüfen).';
    showRegMsg(msg, 'success');

    const msgBox = document.getElementById('reg-msg');
    if (msgBox) {
      const resendBtn = document.createElement('button');
      resendBtn.type = 'button';
      resendBtn.className = 'btn btn-secondary btn-sm';
      resendBtn.style.marginTop = '8px';
      resendBtn.textContent = '📩 Bestätigungs-Link erneut senden';
      resendBtn.onclick = () => resendConfirmationEmail(email);
      msgBox.appendChild(document.createElement('br'));
      msgBox.appendChild(resendBtn);
    }
  } catch (err) {
    const rawMsg = err?.message || 'Unbekannter Fehler';
    const isRateLimit = /rate limit|too many|429/i.test(rawMsg);
    showRegMsg(
      isRateLimit
        ? 'Zu viele E-Mails in kurzer Zeit (Supabase E-Mail-Limit). Bitte warte kurz oder konfiguriere eigenes SMTP im Supabase-Dashboard.'
        : 'Registrierungs-Fehler: ' + rawMsg,
      'error'
    );
  }
}

export async function handleSignup(options = {}) {
  const email = (options.email || document.getElementById('email')?.value || '').trim();
  const password = (options.password || document.getElementById('password')?.value || '').trim();
  const requestedType = String(options.accountType || '').toLowerCase();

  if (!email || !password) {
    showAuthMsg('Bitte E-Mail und Passwort eingeben.', 'error');
    return;
  }
  if (!isValidEmailFormat(email)) {
    showAuthMsg('Bitte gib eine gültige E-Mail-Adresse ein.', 'error');
    return;
  }

  const isAcAt = email.toLowerCase().endsWith('.ac.at');
  if (requestedType === 'student' && !isAcAt) {
    showAuthMsg('Für einen Studenten-Account ist eine offizielle Universitäts-E-Mail (.ac.at) erforderlich!', 'error');
    return;
  }
  if (password.length < 8) {
    showAuthMsg('Das Passwort muss mindestens 8 Zeichen lang sein.', 'error');
    return;
  }
  if (!navigator.onLine) {
    renderOfflineBanner(true);
    showAuthMsg('Keine Internetverbindung. Registrierung aktuell nicht möglich.', 'error');
    return;
  }

  const resolved = resolveAccountMeta(email, {
    account_type: requestedType || (isAcAt ? 'student' : 'non_student'),
    university: options.university,
    full_name: options.fullName
  });

  try {
    await safeAsyncAction(() => _supabase.auth.signOut({ scope: 'global' }), { silent: true });
    localStorage.clear();
    sessionStorage.clear();
    state.currentUserEmail = null;

    const emailRedirectTo = getAuthRedirectUrl();
    const signUpOptions = {
      data: {
        email_confirm: true,
        full_name: resolved.fullName,
        account_type: resolved.accountType,
        university: resolved.university
      }
    };
    if (emailRedirectTo) signUpOptions.emailRedirectTo = emailRedirectTo;

    const { data, error } = await _supabase.auth.signUp({ email, password, options: signUpOptions });
    if (error) throw error;

    if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      showAuthMsg('Diese E-Mail-Adresse ist bereits registriert. Bitte logge dich ein oder nutze „Passwort vergessen?“.', 'error');
      return;
    }

    const userEmail = data.user?.email || email;
    if (data?.session) {
      state.currentUserEmail = userEmail;
      await checkAndCreateUserRecord(userEmail, {
        account_type: resolved.accountType,
        university: resolved.university,
        full_name: resolved.fullName
      });
    }

    const successMsg = resolved.isStudent
      ? 'Account erfolgreich erstellt! .ac.at Studenten-Status erkannt 🎓. Bitte E-Mail bestätigen.'
      : 'Community-Account erfolgreich erstellt! 👤 Bitte E-Mail-Adresse bestätigen.';
    showAuthMsg(successMsg, 'success');

    if (data?.session) setTimeout(() => { initMainApp(); }, 1500);
  } catch (err) {
    console.error('Signup-Fehler Details:', err);
    showAuthMsg('Registrierungs-Fehler: ' + (err?.message || 'Unbekannter Fehler'), 'error');
  }
}

export async function checkAndCreateUserRecord(email, meta = {}) {
  try {
    const resolved = resolveAccountMeta(email, meta);

    const { data: existingUser } = await _supabase
      .from('users')
      .select('*')
      .eq('email', email)
      .maybeSingle();

    if (!existingUser) {
      await _supabase.from('users').insert([{
        id: crypto.randomUUID(),
        email,
        username: email.split('@')[0],
        full_name: resolved.fullName,
        university: resolved.university,
        account_type: resolved.accountType,
        is_verified_student: resolved.isStudent,
        logic_score: 50,
        created_at: new Date().toISOString()
      }]);
      state.isVerifiedStudent = resolved.isStudent;
      state.accountType = resolved.accountType;
    } else {
      const existingType = existingUser.account_type || (resolved.isStudent ? 'student' : 'non_student');
      const nextIsStudent = Boolean(existingUser.is_verified_student || (resolved.isAcAt && existingType !== 'non_student'));
      const nextType = nextIsStudent ? 'student' : 'non_student';
      state.isVerifiedStudent = nextIsStudent;
      state.accountType = nextType;
    }
  } catch (err) {
    console.error('Fehler beim Prüfen des User-Records:', err);
  }
}

export async function handleForgotPassword() {
  const email = document.getElementById('email')?.value.trim();
  if (!email) {
    showAuthMsg('Bitte gib oben deine E-Mail-Adresse für den Reset ein.', 'error');
    return;
  }

  try {
    const redirectTo = getAuthRedirectUrl();
    const { error } = await _supabase.auth.resetPasswordForEmail(email, redirectTo ? { redirectTo } : undefined);
    if (error) throw error;
    showAuthMsg('Passwort-Zurücksetzen-Link wurde an deine E-Mail gesendet! 💌', 'success');
  } catch (err) {
    showAuthMsg('Fehler beim Zurücksetzen: ' + err.message, 'error');
  }
}

async function promptAndApplyNewPassword() {
  if (recoveryPromptActive) return;
  recoveryPromptActive = true;
  try {
    const newPassword = prompt('Bitte gib dein neues, sicheres Passwort ein (min. 8 Zeichen, 1 Zahl, 1 Sonderzeichen):');
    if (!newPassword) return;
    const missing = getPasswordPolicyErrors(newPassword);
    if (missing.length > 0) {
      alert('Das Passwort erfüllt nicht alle Kriterien. Es fehlt: ' + missing.join(', ') + '.');
      return;
    }

    const { error } = await _supabase.auth.updateUser({ password: newPassword });
    if (error) throw error;
    alert('Passwort erfolgreich aktualisiert! Du kannst dich jetzt einloggen. 🚀');
    window.location.href = window.location.pathname;
  } catch (err) {
    alert('Fehler beim Aktualisieren des Passworts: ' + (err?.message || 'Unbekannter Fehler'));
  } finally {
    recoveryPromptActive = false;
  }
}

export async function checkPasswordRecoveryFlow() {
  const hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
  const queryParams = new URLSearchParams(window.location.search || '');
  const urlError = hashParams.get('error_description') || queryParams.get('error_description');
  if (urlError) {
    showAuthMsg('Bestätigungs- oder Reset-Link ungültig/abgelaufen: ' + decodeURIComponent(urlError.replace(/\+/g, ' ')), 'error');
  }

  _supabase.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      promptAndApplyNewPassword();
    }
  });

  if (hashParams.get('type') === 'recovery' || queryParams.get('type') === 'recovery') {
    await promptAndApplyNewPassword();
  }
}

export function togglePasswordVisibility() {
  const pwInput = document.getElementById('password');
  if (!pwInput) return;
  pwInput.type = pwInput.type === 'password' ? 'text' : 'password';
}

export async function resetUser() {
  document.getElementById('score')?.classList.add('hidden');
  document.getElementById('theme-toggle-btn')?.classList.add('hidden');
  await safeAsyncAction(() => _supabase.auth.signOut({ scope: 'global' }), { silent: true });
  resetFeedFeedbackLoginState();
  state.currentUserEmail = null;
  state.accountType = 'student';
  state.isVerifiedStudent = false;
  state.isAdminUser = false;
  state.allowNonStudentContact = true;
  state.allowNonStudentPosts = true;
  localStorage.clear();
  sessionStorage.clear();
  window.location.href = window.location.pathname;
}

export async function initMainApp() {
  if (mainAppSessionInitializer) {
    await mainAppSessionInitializer();
    return;
  }

  document.getElementById('auth-gate')?.classList.add('hidden');
  document.getElementById('main-app')?.classList.remove('hidden');
  document.getElementById('score')?.classList.remove('hidden');
  document.getElementById('theme-toggle-btn')?.classList.remove('hidden');
  document.getElementById('logout-btn')?.classList.remove('hidden');
  document.getElementById('header-profile-btn')?.classList.remove('hidden');

  const isMasterAdmin = isMasterAdminEmail(state.currentUserEmail);
  state.isAdminUser = Boolean(isMasterAdmin);

  if (isMasterAdmin) {
    document.getElementById('header-admin-tab-btn')?.classList.remove('hidden');
    document.getElementById('score')?.classList.add('admin-badge');
  }

  let loadedUserData = null;
  try {
    const { data: userData } = await _supabase.from('users').select('*').eq('email', state.currentUserEmail).single();
    if (userData) {
      loadedUserData = userData;
      const scoreBadge = document.getElementById('score');
      if (scoreBadge) scoreBadge.textContent = `${userData.logic_score || 0} P`;

      const isStudent = Boolean(userData.is_verified_student && userData.account_type !== 'non_student');
      state.isVerifiedStudent = isStudent;
      state.accountType = isStudent ? 'student' : 'non_student';

      const badgeContainer = document.getElementById('verified-student-badge-container');
      if (badgeContainer) {
        badgeContainer.innerHTML = isStudent
          ? `<span class="account-type-badge account-type-badge--student">${getAccountTypeLabel('badgeVerifiedStudent')}</span>`
          : `<span class="account-type-badge account-type-badge--community">${getAccountTypeLabel('badgeNonStudent')}</span>`;
      }

      if (isMasterAdmin || userData.is_admin || userData.role === 'admin') {
        state.isAdminUser = true;
        document.getElementById('header-admin-tab-btn')?.classList.remove('hidden');
        if (scoreBadge) scoreBadge.classList.add('admin-badge');
      }
    }
  } catch (err) {
    console.error('Fehler beim Laden der User-Daten:', err);
  }

  await loadFeedFeedbackLoginState(loadedUserData || state.currentUserEmail);
  loadCampusFeed('foryou');
  loadLiveStreams();
  loadMyProfilePosts();
}

window.handleLogin = handleLogin;
window.handleSignup = handleSignup;
window.submitRegistration = submitRegistration;
window.resendConfirmationEmail = resendConfirmationEmail;
window.handleForgotPassword = handleForgotPassword;
window.togglePasswordVisibility = togglePasswordVisibility;
window.resetUser = resetUser;
window.showAuthMsg = showAuthMsg;