import { _supabase } from './config.js';
import { state } from './state.js';
import { loadCampusFeed, loadMyProfilePosts } from './features/feed.js';
import { loadLiveStreams } from './features/live.js';
import { getAccountTypeLabel } from './features/account-type-i18n.js';
import { recordUserLoginForFeedFeedback, loadFeedFeedbackLoginState, resetFeedFeedbackLoginState } from './features/feed-feedback.js';

function isValidEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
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

export async function handleLogin() {
  const email = document.getElementById('email')?.value.trim();
  const password = document.getElementById('password')?.value.trim();

  if (!email || !password) {
    showAuthMsg('Bitte E-Mail und Passwort eingeben.', 'error');
    return;
  }

  try {
    const { data, error } = await _supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;

    state.currentUserEmail = data.user.email;
    await checkAndCreateUserRecord(data.user.email, data.user.user_metadata || {});
    await recordUserLoginForFeedFeedback(data.user.email);
    await initMainApp();
  } catch (err) {
    showAuthMsg('Login-Fehler: ' + err.message, 'error');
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

  const resolved = resolveAccountMeta(email, {
    account_type: requestedType || (isAcAt ? 'student' : 'non_student'),
    university: options.university,
    full_name: options.fullName
  });

  try {
    await _supabase.auth.signOut({ scope: 'global' });

    localStorage.clear();
    sessionStorage.clear();

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.includes('supabase') || key.includes('sb-'))) {
        localStorage.removeItem(key);
      }
    }

    state.currentUserEmail = null;

    const { data, error } = await _supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          email_confirm: true,
          full_name: resolved.fullName,
          account_type: resolved.accountType,
          university: resolved.university
        }
      }
    });

    if (error) throw error;

    const userEmail = data.user?.email || email;
    state.currentUserEmail = userEmail;
    await checkAndCreateUserRecord(userEmail, {
      account_type: resolved.accountType,
      university: resolved.university,
      full_name: resolved.fullName
    });

    const successMsg = resolved.isStudent
      ? 'Account erfolgreich erstellt! .ac.at Studenten-Status erkannt 🎓. Bitte E-Mail bestätigen.'
      : 'Community-Account erfolgreich erstellt! 👤 Bitte E-Mail-Adresse bestätigen.';
    showAuthMsg(successMsg, 'success');

    setTimeout(() => { initMainApp(); }, 1500);
  } catch (err) {
    console.error('Signup-Fehler Details:', err);
    showAuthMsg('Registrierungs-Fehler: ' + (err.message || 'Unbekannter Fehler'), 'error');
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

      if (existingUser.is_verified_student !== nextIsStudent || existingUser.account_type !== nextType) {
        await _supabase
          .from('users')
          .update({ is_verified_student: nextIsStudent, account_type: nextType })
          .eq('email', email);
      }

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
    const redirectTo = window.location.origin + window.location.pathname;
    const { error } = await _supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
    showAuthMsg('Passwort-Zurücksetzen-Link wurde an deine E-Mail gesendet! 💌', 'success');
  } catch (err) {
    showAuthMsg('Fehler beim Zurücksetzen: ' + err.message, 'error');
  }
}

export async function checkPasswordRecoveryFlow() {
  const hash = window.location.hash;
  if (hash && hash.includes('type=recovery')) {
    const newPassword = prompt('Bitte gib dein neues, sicheres Passwort ein (min. 8 Zeichen):');
    if (!newPassword || newPassword.length < 8) {
      alert('Das Passwort muss mindestens 8 Zeichen lang sein.');
      return;
    }

    try {
      const { error } = await _supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      alert('Passwort erfolgreich aktualisiert! Du kannst dich jetzt einloggen. 🚀');
      window.location.href = window.location.pathname;
    } catch (err) {
      alert('Fehler beim Aktualisieren des Passworts: ' + err.message);
    }
  }
}

function showAuthMsg(text, type) {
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

export function togglePasswordVisibility() {
  const pwInput = document.getElementById('password');
  if (!pwInput) return;
  pwInput.type = pwInput.type === 'password' ? 'text' : 'password';
}

export function resetUser() {
  _supabase.auth.signOut({ scope: 'global' });
  resetFeedFeedbackLoginState();
  state.currentUserEmail = null;
  state.accountType = 'student';
  state.isVerifiedStudent = false;
  localStorage.clear();
  sessionStorage.clear();
  window.location.href = window.location.pathname;
}

export async function initMainApp() {
  document.getElementById('auth-gate')?.classList.add('hidden');
  document.getElementById('main-app')?.classList.remove('hidden');

  document.getElementById('logout-btn')?.classList.remove('hidden');
  document.getElementById('header-profile-btn')?.classList.remove('hidden');

  const isMasterAdmin = (
    state.currentUserEmail?.toLowerCase() === 'office@pure-logic.at' ||
    state.currentUserEmail?.toLowerCase() === 'admin@pure-logic.at' ||
    state.currentUserEmail?.toLowerCase().includes('admin')
  );

  if (isMasterAdmin) {
    const adminBtn = document.getElementById('header-admin-tab-btn');
    if (adminBtn) adminBtn.classList.remove('hidden');
    const scoreBadge = document.getElementById('score');
    if (scoreBadge) scoreBadge.classList.add('admin-badge');
  }

  let loadedUserData = null;
  try {
    const { data: userData } = await _supabase
      .from('users')
      .select('*')
      .eq('email', state.currentUserEmail)
      .single();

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

      if (userData.is_admin || userData.role === 'admin') {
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
window.handleForgotPassword = handleForgotPassword;
window.togglePasswordVisibility = togglePasswordVisibility;
window.resetUser = resetUser;