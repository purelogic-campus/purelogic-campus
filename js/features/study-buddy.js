// js/features/study-buddy.js • Lernpartner-Matching-Modul / Study Buddy Finder (Punkt 41)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { validateInputOrAlert } from './moderation.js';
import { prefetchStaffBadges, renderStaffBadgeHtml } from './staff-verification.js';
import { getStudyBuddyLabel } from './study-buddy-i18n.js';

const BUDDY_PROFILES_CACHE_KEY = 'pure_logic_study_buddy_profiles_v1';
const BUDDY_MATCHES_CACHE_KEY = 'pure_logic_study_buddy_matches_v1';

const UNI_OPTIONS = [
  'Universität Wien',
  'TU Wien',
  'Wirtschaftsuniversität Wien (WU)',
  'MedUni Wien',
  'BOKU Wien',
  'FH Wien'
];

let buddyProfiles = [];
let buddyUsersMap = new Map();
let buddyMatches = [];
let activeBuddyTab = 'discover';
let searchFilter = '';
let uniFilter = 'all';
let styleFilter = 'all';
let availFilter = 'all';
let lastFocusedBeforeBuddyModal = null;

function canUseNetwork() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;').replace(/"/g, '&quot;');
}

function readJsonCache(key, fallback = []) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : fallback;
    return parsed ?? fallback;
  } catch (_e) {
    return fallback;
  }
}

function writeJsonCache(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_e) {}
}

function parseSubjects(raw) {
  return String(raw || '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function getStyleLabel(style) {
  const map = {
    pomodoro: getStudyBuddyLabel('studyBuddyStylePomodoro', '🍅 Pomodoro'),
    quiet_bib: getStudyBuddyLabel('studyBuddyStyleQuiet', '🤫 Ruhige Bib'),
    discussion: getStudyBuddyLabel('studyBuddyStyleDiscussion', '🗣️ Diskussion / Team'),
    online_call: getStudyBuddyLabel('studyBuddyStyleOnline', '💻 Online-Call'),
    mixed: getStudyBuddyLabel('studyBuddyStyleMixed', '🔄 Flexibel')
  };
  return map[style] || map.mixed;
}

function getAvailLabel(avail) {
  const map = {
    mornings: getStudyBuddyLabel('studyBuddyAvailMornings', '🌅 Vormittag'),
    afternoons: getStudyBuddyLabel('studyBuddyAvailAfternoons', '☀️ Nachmittag'),
    evenings: getStudyBuddyLabel('studyBuddyAvailEvenings', '🌙 Abend'),
    weekends: getStudyBuddyLabel('studyBuddyAvailWeekends', '📅 Wochenende'),
    flexible: getStudyBuddyLabel('studyBuddyAvailFlexible', '⏰ Flexibel')
  };
  return map[avail] || map.flexible;
}

function computeStudyMatch(myProfile, otherProfile) {
  if (!myProfile || !otherProfile) return { score: null, sharedSubjects: [] };
  let score = 0;
  const sharedSubjects = [];

  if (myProfile.university && otherProfile.university && myProfile.university.toLowerCase() === otherProfile.university.toLowerCase()) {
    score += 25;
  }

  const mySubjects = parseSubjects(myProfile.subjects).map((s) => s.toLowerCase());
  const otherSubjectsRaw = parseSubjects(otherProfile.subjects);
  if (mySubjects.length > 0 && otherSubjectsRaw.length > 0) {
    otherSubjectsRaw.forEach((orig) => {
      const low = orig.toLowerCase();
      if (mySubjects.some((ms) => ms === low || ms.includes(low) || low.includes(ms))) {
        sharedSubjects.push(orig);
      }
    });
    const ratio = sharedSubjects.length / Math.max(1, Math.min(mySubjects.length, otherSubjectsRaw.length));
    score += Math.min(35, Math.round(ratio * 35));
  }

  const myProg = String(myProfile.study_program || '').trim().toLowerCase();
  const othProg = String(otherProfile.study_program || '').trim().toLowerCase();
  if (myProg && othProg) {
    if (myProg === othProg) score += 15;
    else if (myProg.includes(othProg) || othProg.includes(myProg)) score += 10;
  }

  if (myProfile.learning_style && otherProfile.learning_style) {
    if (myProfile.learning_style === otherProfile.learning_style) score += 15;
    else if (myProfile.learning_style === 'mixed' || otherProfile.learning_style === 'mixed') score += 9;
  }

  if (myProfile.availability && otherProfile.availability) {
    if (myProfile.availability === otherProfile.availability) score += 10;
    else if (myProfile.availability === 'flexible' || otherProfile.availability === 'flexible') score += 7;
  }

  return { score: Math.min(100, score), sharedSubjects };
}

function getMatchRelationWith(targetEmail) {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  const target = String(targetEmail || '').trim().toLowerCase();
  if (!me || !target) return null;
  return buddyMatches.find((m) => {
    const r = String(m.requester_email || '').toLowerCase();
    const t = String(m.target_email || '').toLowerCase();
    return (r === me && t === target) || (r === target && t === me);
  }) || null;
}

function getMyBuddyProfile() {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!me) return null;
  return buddyProfiles.find((p) => String(p.user_email || '').toLowerCase() === me) || null;
}

function ensureStudyBuddyModalInDom() {
  let overlay = document.getElementById('study-buddy-modal');
  if (overlay) return overlay;

  overlay = document.createElement('div');
  overlay.id = 'study-buddy-modal';
  overlay.className = 'study-buddy-overlay hidden';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'study-buddy-modal-title');
  overlay.innerHTML = `
    <div class="container-box study-buddy-shell">
      <div class="study-buddy-header">
        <div>
          <h3 id="study-buddy-modal-title" class="study-buddy-title">${escapeHtml(getStudyBuddyLabel('studyBuddyModalTitle', '🤝 Study Buddy Finder'))}</h3>
          <p class="study-buddy-subtitle">${escapeHtml(getStudyBuddyLabel('studyBuddyModalSubtitle', 'Finde passende Lernpartner nach Studiengang, Fächern, Lernstil & Zeitfenster.'))}</p>
        </div>
        <div class="study-buddy-header-actions">
          <button type="button" class="btn btn-secondary btn-sm" onclick="refreshStudyBuddyData(false)" aria-label="Study Buddies aktualisieren">🔄</button>
          <button type="button" class="study-buddy-close-btn" onclick="closeStudyBuddyModal()" aria-label="Study Buddy Finder schließen">✕</button>
        </div>
      </div>

      <div id="study-buddy-tabs" class="study-buddy-tabs" role="tablist">
        <button type="button" role="tab" class="cat-pill active" data-sb-tab="discover" onclick="setStudyBuddyTab('discover')">${escapeHtml(getStudyBuddyLabel('studyBuddyTabDiscover', '🎯 Matches'))}</button>
        <button type="button" role="tab" class="cat-pill" data-sb-tab="requests" onclick="setStudyBuddyTab('requests')">${escapeHtml(getStudyBuddyLabel('studyBuddyTabRequests', '🤝 Anfragen & Buddies'))}</button>
        <button type="button" role="tab" class="cat-pill" data-sb-tab="profile" onclick="setStudyBuddyTab('profile')">${escapeHtml(getStudyBuddyLabel('studyBuddyTabProfile', '📝 Mein Lernprofil'))}</button>
      </div>

      <div id="study-buddy-offline-note" class="hidden moddb-offline-note"></div>

      <div id="study-buddy-discover-filters" class="study-buddy-filters">
        <input type="search" id="sb-search-input" aria-label="Study Buddies durchsuchen" placeholder="${escapeAttr(getStudyBuddyLabel('studyBuddySearchPlaceholder', '🔍 Nach Fach, Studiengang, Lernziel oder @Name suchen...'))}" oninput="setStudyBuddyFilter('search', this.value)">
        <div class="study-buddy-filter-grid">
          <select id="sb-uni-filter" aria-label="Universität filtern" onchange="setStudyBuddyFilter('uni', this.value)">
            <option value="all">${escapeHtml(getStudyBuddyLabel('studyBuddyAllUnis', 'Alle Unis'))}</option>
            ${UNI_OPTIONS.map((u) => `<option value="${escapeAttr(u)}">${escapeHtml(u)}</option>`).join('')}
          </select>
          <select id="sb-style-filter" aria-label="Lernstil filtern" onchange="setStudyBuddyFilter('style', this.value)">
            <option value="all">${escapeHtml(getStudyBuddyLabel('studyBuddyAllStyles', 'Alle Lernstile'))}</option>
            <option value="pomodoro">${escapeHtml(getStudyBuddyLabel('studyBuddyStylePomodoro', '🍅 Pomodoro'))}</option>
            <option value="quiet_bib">${escapeHtml(getStudyBuddyLabel('studyBuddyStyleQuiet', '🤫 Ruhige Bib'))}</option>
            <option value="discussion">${escapeHtml(getStudyBuddyLabel('studyBuddyStyleDiscussion', '🗣️ Diskussion / Team'))}</option>
            <option value="online_call">${escapeHtml(getStudyBuddyLabel('studyBuddyStyleOnline', '💻 Online-Call'))}</option>
            <option value="mixed">${escapeHtml(getStudyBuddyLabel('studyBuddyStyleMixed', '🔄 Flexibel'))}</option>
          </select>
          <select id="sb-avail-filter" aria-label="Zeitfenster filtern" onchange="setStudyBuddyFilter('avail', this.value)">
            <option value="all">${escapeHtml(getStudyBuddyLabel('studyBuddyAllAvail', 'Alle Zeiten'))}</option>
            <option value="mornings">${escapeHtml(getStudyBuddyLabel('studyBuddyAvailMornings', '🌅 Vormittag'))}</option>
            <option value="afternoons">${escapeHtml(getStudyBuddyLabel('studyBuddyAvailAfternoons', '☀️ Nachmittag'))}</option>
            <option value="evenings">${escapeHtml(getStudyBuddyLabel('studyBuddyAvailEvenings', '🌙 Abend'))}</option>
            <option value="weekends">${escapeHtml(getStudyBuddyLabel('studyBuddyAvailWeekends', '📅 Wochenende'))}</option>
            <option value="flexible">${escapeHtml(getStudyBuddyLabel('studyBuddyAvailFlexible', '⏰ Flexibel'))}</option>
          </select>
        </div>
      </div>

      <div id="study-buddy-body" class="study-buddy-body" aria-live="polite"></div>
    </div>
  `;

  overlay.addEventListener('click', (e) => { if (e.target === overlay) closeStudyBuddyModal(); });
  document.body.appendChild(overlay);
  return overlay;
}

function updateBuddyTabsUi() {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  const incomingPending = buddyMatches.filter((m) => m.status === 'pending' && String(m.target_email || '').toLowerCase() === me).length;
  const acceptedCount = buddyMatches.filter((m) => m.status === 'accepted').length;

  document.querySelectorAll('#study-buddy-tabs button[data-sb-tab]').forEach((btn) => {
    const t = btn.getAttribute('data-sb-tab');
    const isAct = t === activeBuddyTab;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
    if (t === 'requests') {
      const base = getStudyBuddyLabel('studyBuddyTabRequests', '🤝 Anfragen & Buddies');
      btn.innerHTML = `${escapeHtml(base)} (${acceptedCount})${incomingPending > 0 ? ` <span class="moddb-pending-dot">${incomingPending}</span>` : ''}`;
    }
  });

  document.getElementById('study-buddy-discover-filters')?.classList.toggle('hidden', activeBuddyTab !== 'discover');
}

function renderProfileCardHtml(profile, options = {}) {
  const { matchInfo = null, relation = null } = options;
  const email = String(profile.user_email || '').trim().toLowerCase();
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  const userObj = buddyUsersMap.get(email) || {};
  const displayName = userObj.full_name || userObj.username || email.split('@')[0] || 'Student';
  const handle = userObj.username ? `@${String(userObj.username).replace(/^@+/, '')}` : `@${email.split('@')[0]}`;
  const avatarUrl = userObj.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(email)}`;
  const staffBadge = renderStaffBadgeHtml(email, 'compact');
  const subjects = parseSubjects(profile.subjects);
  const sharedLower = new Set((matchInfo?.sharedSubjects || []).map((s) => s.toLowerCase()));

  let actionHtml = '';
  if (relation?.status === 'accepted') {
    actionHtml = `
      <span class="campus-badge success">${escapeHtml(getStudyBuddyLabel('studyBuddyMatchedBadge', '✅ Study Buddy'))}</span>
      <button type="button" class="btn btn-sm sb-msg-btn" onclick="openStudyBuddyDm('${escapeAttr(email)}')">${escapeHtml(getStudyBuddyLabel('studyBuddyMessageBtn', '💬 Nachricht'))}</button>
    `;
  } else if (relation?.status === 'pending') {
    const isIncoming = String(relation.target_email || '').toLowerCase() === me;
    if (isIncoming) {
      actionHtml = `
        <button type="button" class="btn btn-sm moddb-approve-btn" onclick="respondStudyBuddyRequest('${escapeAttr(relation.id)}','accepted')">${escapeHtml(getStudyBuddyLabel('studyBuddyAcceptBtn', '✅ Annehmen'))}</button>
        <button type="button" class="btn btn-secondary btn-sm moddb-reject-btn" onclick="respondStudyBuddyRequest('${escapeAttr(relation.id)}','declined')">${escapeHtml(getStudyBuddyLabel('studyBuddyDeclineBtn', '❌ Ablehnen'))}</button>
      `;
    } else {
      actionHtml = `
        <span class="campus-badge warning">${escapeHtml(getStudyBuddyLabel('studyBuddyPendingSent', '⏳ Anfrage offen'))}</span>
        <button type="button" class="btn btn-secondary btn-sm" onclick="removeStudyBuddyRelation('${escapeAttr(relation.id)}')">✕</button>
      `;
    }
  } else {
    actionHtml = `<button type="button" class="btn btn-sm sb-connect-btn" onclick="sendStudyBuddyRequest('${escapeAttr(email)}')">${escapeHtml(getStudyBuddyLabel('studyBuddyConnectBtn', '🤝 Lern-Anfrage'))}</button>`;
  }

  const scoreClass = matchInfo?.score >= 70 ? 'is-high' : matchInfo?.score >= 45 ? 'is-mid' : 'is-low';
  const scoreBadge = matchInfo && typeof matchInfo.score === 'number'
    ? `<span class="sb-match-score ${scoreClass}">🎯 ${matchInfo.score}% Match</span>`
    : '';

  return `
    <article class="sb-card">
      <div class="sb-card-top">
        <button type="button" class="sb-user-trigger" onclick="if(window.openPublicProfile) window.openPublicProfile('${escapeAttr(email)}');">
          <img src="${escapeAttr(avatarUrl)}" alt="${escapeAttr(displayName)}" class="sb-avatar">
          <div class="sb-user-meta">
            <div class="sb-user-name-row">
              <strong>${escapeHtml(displayName)}</strong>
              ${staffBadge}
            </div>
            <div class="sb-user-sub">${escapeHtml(handle)} • ${escapeHtml(profile.university || 'Uni Wien')}${profile.semester ? ` • ${escapeHtml(profile.semester)}. Sem.` : ''}</div>
          </div>
        </button>
        ${scoreBadge}
      </div>

      <div class="sb-program-row">🎓 <strong>${escapeHtml(profile.study_program || 'Studium')}</strong></div>

      <div class="sb-badges-row">
        <span class="campus-badge">${escapeHtml(getStyleLabel(profile.learning_style))}</span>
        <span class="campus-badge">${escapeHtml(getAvailLabel(profile.availability))}</span>
        ${profile.preferred_location ? `<span class="campus-badge">📍 ${escapeHtml(profile.preferred_location)}</span>` : ''}
      </div>

      ${subjects.length > 0 ? `
        <div class="sb-subjects-row">
          ${subjects.map((subj) => `<span class="sb-subject-chip ${sharedLower.has(subj.toLowerCase()) ? 'is-shared' : ''}">${sharedLower.has(subj.toLowerCase()) ? '✨ ' : ''}${escapeHtml(subj)}</span>`).join('')}
        </div>
      ` : ''}

      ${profile.goal_note ? `<div class="sb-goal-note">${escapeHtml(profile.goal_note)}</div>` : ''}

      <div class="sb-card-footer">
        <div class="sb-card-actions">${actionHtml}</div>
      </div>
    </article>
  `;
}

function renderDiscoverTab(body) {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  const myProfile = getMyBuddyProfile();
  const q = searchFilter.trim().toLowerCase();

  let html = '';
  if (!myProfile) {
    html += `
      <div class="sb-setup-callout">
        <span>📝 Lege dein kurzes Lernprofil an, um deinen persönlichen Match-Score (%) & gemeinsame Fächer zu sehen!</span>
        <button type="button" class="btn btn-sm" onclick="setStudyBuddyTab('profile')">Profil anlegen</button>
      </div>
    `;
  }

  const candidates = buddyProfiles
    .filter((p) => p.is_active !== false && String(p.user_email || '').toLowerCase() !== me)
    .map((p) => {
      const email = String(p.user_email || '').toLowerCase();
      const userObj = buddyUsersMap.get(email) || {};
      const matchInfo = computeStudyMatch(myProfile, p);
      const relation = getMatchRelationWith(email);
      return { profile: p, userObj, matchInfo, relation };
    })
    .filter(({ profile, userObj }) => {
      if (uniFilter !== 'all' && String(profile.university || '').toLowerCase() !== uniFilter.toLowerCase()) return false;
      if (styleFilter !== 'all' && profile.learning_style !== styleFilter) return false;
      if (availFilter !== 'all' && profile.availability !== availFilter) return false;
      if (!q) return true;
      const hay = [
        profile.study_program,
        profile.subjects,
        profile.goal_note,
        profile.preferred_location,
        profile.university,
        userObj.full_name,
        userObj.username,
        profile.user_email
      ].join(' ').toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => {
      const sA = a.matchInfo?.score ?? -1;
      const sB = b.matchInfo?.score ?? -1;
      if (sB !== sA) return sB - sA;
      return new Date(b.profile.updated_at || 0).getTime() - new Date(a.profile.updated_at || 0).getTime();
    });

  if (candidates.length === 0) {
    html += `<div class="moddb-empty-state">${escapeHtml(getStudyBuddyLabel('studyBuddyEmptyMatches', 'Keine passenden Study Buddies gefunden. Passe Filter an oder speichere dein Lernprofil!'))}</div>`;
  } else {
    html += `<div class="sb-list-stack">${candidates.map((c) => renderProfileCardHtml(c.profile, { matchInfo: c.matchInfo, relation: c.relation })).join('')}</div>`;
  }
  body.innerHTML = html;
}

function renderRequestsTab(body) {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  const incoming = buddyMatches.filter((m) => m.status === 'pending' && String(m.target_email || '').toLowerCase() === me);
  const accepted = buddyMatches.filter((m) => m.status === 'accepted');
  const outgoing = buddyMatches.filter((m) => m.status === 'pending' && String(m.requester_email || '').toLowerCase() === me);

  if (!incoming.length && !accepted.length && !outgoing.length) {
    body.innerHTML = `<div class="moddb-empty-state">${escapeHtml(getStudyBuddyLabel('studyBuddyEmptyRequests', 'Noch keine Lern-Anfragen oder bestätigten Study Buddies vorhanden.'))}</div>`;
    return;
  }

  const renderMatchRow = (match, roleType) => {
    const partnerEmail = String(String(match.requester_email || '').toLowerCase() === me ? match.target_email : match.requester_email).trim().toLowerCase();
    const userObj = buddyUsersMap.get(partnerEmail) || {};
    const profileObj = buddyProfiles.find((p) => String(p.user_email || '').toLowerCase() === partnerEmail);
    const displayName = userObj.full_name || userObj.username || partnerEmail.split('@')[0];
    const avatarUrl = userObj.avatar_url || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(partnerEmail)}`;
    const staffBadge = renderStaffBadgeHtml(partnerEmail, 'compact');

    return `
      <div class="sb-request-card">
        <div class="sb-card-top">
          <button type="button" class="sb-user-trigger" onclick="if(window.openPublicProfile) window.openPublicProfile('${escapeAttr(partnerEmail)}');">
            <img src="${escapeAttr(avatarUrl)}" alt="${escapeAttr(displayName)}" class="sb-avatar">
            <div class="sb-user-meta">
              <div class="sb-user-name-row"><strong>${escapeHtml(displayName)}</strong> ${staffBadge}</div>
              <div class="sb-user-sub">${escapeHtml(profileObj ? `${profileObj.study_program} • ${profileObj.university}` : partnerEmail)}</div>
            </div>
          </button>
          ${roleType === 'accepted' ? `<span class="campus-badge success">${escapeHtml(getStudyBuddyLabel('studyBuddyMatchedBadge', '✅ Study Buddy'))}</span>` : ''}
        </div>
        ${match.intro_message ? `<div class="sb-goal-note">💬 „${escapeHtml(match.intro_message)}“</div>` : ''}
        <div class="sb-card-footer">
          ${roleType === 'incoming' ? `
            <div class="sb-card-actions">
              <button type="button" class="btn btn-sm moddb-approve-btn" onclick="respondStudyBuddyRequest('${escapeAttr(match.id)}','accepted')">${escapeHtml(getStudyBuddyLabel('studyBuddyAcceptBtn', '✅ Annehmen'))}</button>
              <button type="button" class="btn btn-secondary btn-sm moddb-reject-btn" onclick="respondStudyBuddyRequest('${escapeAttr(match.id)}','declined')">${escapeHtml(getStudyBuddyLabel('studyBuddyDeclineBtn', '❌ Ablehnen'))}</button>
            </div>
          ` : roleType === 'accepted' ? `
            <div class="sb-card-actions">
              <button type="button" class="btn btn-sm sb-msg-btn" onclick="openStudyBuddyDm('${escapeAttr(partnerEmail)}')">${escapeHtml(getStudyBuddyLabel('studyBuddyMessageBtn', '💬 Nachricht'))}</button>
              <button type="button" class="btn btn-secondary btn-sm" onclick="removeStudyBuddyRelation('${escapeAttr(match.id)}')">🗑️ Entfernen</button>
            </div>
          ` : `
            <div class="sb-card-actions">
              <span class="campus-badge warning">${escapeHtml(getStudyBuddyLabel('studyBuddyPendingSent', '⏳ Anfrage offen'))}</span>
              <button type="button" class="btn btn-secondary btn-sm" onclick="removeStudyBuddyRelation('${escapeAttr(match.id)}')">Zurückziehen</button>
            </div>
          `}
        </div>
      </div>
    `;
  };

  let html = '';
  if (incoming.length) html += `<h4 class="sb-section-title">📥 Eingehende Lern-Anfragen (${incoming.length})</h4><div class="sb-list-stack">${incoming.map((m) => renderMatchRow(m, 'incoming')).join('')}</div>`;
  if (accepted.length) html += `<h4 class="sb-section-title">🤝 Meine Study Buddies (${accepted.length})</h4><div class="sb-list-stack">${accepted.map((m) => renderMatchRow(m, 'accepted')).join('')}</div>`;
  if (outgoing.length) html += `<h4 class="sb-section-title">📤 Gesendete Anfragen (${outgoing.length})</h4><div class="sb-list-stack">${outgoing.map((m) => renderMatchRow(m, 'outgoing')).join('')}</div>`;
  body.innerHTML = html;
}

function renderMyProfileTab(body) {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  const mine = getMyBuddyProfile() || {};
  const userObj = buddyUsersMap.get(me) || {};
  const defaultUni = mine.university || userObj.university || 'Universität Wien';

  body.innerHTML = `
    <form class="sb-profile-form" onsubmit="event.preventDefault(); saveStudyBuddyProfile();">
      <div class="sb-form-grid-2">
        <div>
          <label for="sb-prof-uni" class="appeal-label">Universität *</label>
          <select id="sb-prof-uni">
            ${UNI_OPTIONS.map((u) => `<option value="${escapeAttr(u)}" ${u === defaultUni ? 'selected' : ''}>${escapeHtml(u)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label for="sb-prof-semester" class="appeal-label">Semester</label>
          <input type="number" id="sb-prof-semester" min="1" max="20" value="${escapeAttr(mine.semester || '')}" placeholder="z. B. 3">
        </div>
      </div>

      <label for="sb-prof-program" class="appeal-label">Studiengang *</label>
      <input type="text" id="sb-prof-program" required value="${escapeAttr(mine.study_program || '')}" placeholder="z. B. Informatik, BWL, Rechtswissenschaften">

      <label for="sb-prof-subjects" class="appeal-label">Fächer / Prüfungen (mit Komma getrennt) *</label>
      <input type="text" id="sb-prof-subjects" required value="${escapeAttr(mine.subjects || '')}" placeholder="z. B. Analysis 1, Statistik, Algorithmen">

      <div class="sb-form-grid-2">
        <div>
          <label for="sb-prof-style" class="appeal-label">Lernstil</label>
          <select id="sb-prof-style">
            <option value="pomodoro" ${mine.learning_style === 'pomodoro' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyStylePomodoro', '🍅 Pomodoro'))}</option>
            <option value="quiet_bib" ${mine.learning_style === 'quiet_bib' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyStyleQuiet', '🤫 Ruhige Bib'))}</option>
            <option value="discussion" ${mine.learning_style === 'discussion' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyStyleDiscussion', '🗣️ Diskussion / Team'))}</option>
            <option value="online_call" ${mine.learning_style === 'online_call' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyStyleOnline', '💻 Online-Call'))}</option>
            <option value="mixed" ${!mine.learning_style || mine.learning_style === 'mixed' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyStyleMixed', '🔄 Flexibel'))}</option>
          </select>
        </div>
        <div>
          <label for="sb-prof-avail" class="appeal-label">Bevorzugte Lernzeit</label>
          <select id="sb-prof-avail">
            <option value="mornings" ${mine.availability === 'mornings' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyAvailMornings', '🌅 Vormittag'))}</option>
            <option value="afternoons" ${mine.availability === 'afternoons' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyAvailAfternoons', '☀️ Nachmittag'))}</option>
            <option value="evenings" ${mine.availability === 'evenings' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyAvailEvenings', '🌙 Abend'))}</option>
            <option value="weekends" ${mine.availability === 'weekends' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyAvailWeekends', '📅 Wochenende'))}</option>
            <option value="flexible" ${!mine.availability || mine.availability === 'flexible' ? 'selected' : ''}>${escapeHtml(getStudyBuddyLabel('studyBuddyAvailFlexible', '⏰ Flexibel'))}</option>
          </select>
        </div>
      </div>

      <label for="sb-prof-location" class="appeal-label">Wunsch-Lernort (optional)</label>
      <input type="text" id="sb-prof-location" value="${escapeAttr(mine.preferred_location || '')}" placeholder="z. B. Hauptbib, TU Freihaus, Discord">

      <label for="sb-prof-goal" class="appeal-label">Lernziel / Beschreibung (optional)</label>
      <textarea id="sb-prof-goal" rows="2" maxlength="320" placeholder="z. B. Suche Lernpartner für die Prüfung Ende Juni, 2× pro Woche...">${escapeHtml(mine.goal_note || '')}</textarea>

      <label class="qr-toggle-label" style="margin-bottom: 10px;">
        <input type="checkbox" id="sb-prof-active" ${mine.is_active !== false ? 'checked' : ''}>
        <span>Im Study-Buddy-Matching sichtbar sein</span>
      </label>

      <button type="submit" class="btn" style="margin-top: 0;">${escapeHtml(getStudyBuddyLabel('studyBuddySaveProfileBtn', '💾 Lernprofil speichern'))}</button>
    </form>
  `;
}

function renderStudyBuddyView() {
  const body = document.getElementById('study-buddy-body');
  if (!body) return;
  updateBuddyTabsUi();
  if (activeBuddyTab === 'requests') renderRequestsTab(body);
  else if (activeBuddyTab === 'profile') renderMyProfileTab(body);
  else renderDiscoverTab(body);
}

export async function refreshStudyBuddyData(silent = false) {
  const body = document.getElementById('study-buddy-body');
  const offlineNote = document.getElementById('study-buddy-offline-note');
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!me) return;

  if (!silent && body && buddyProfiles.length === 0) {
    body.innerHTML = '<div class="moddb-empty-state">Lade Study Buddies... ⏳</div>';
  }

  buddyProfiles = readJsonCache(BUDDY_PROFILES_CACHE_KEY, []);
  buddyMatches = readJsonCache(BUDDY_MATCHES_CACHE_KEY, []);

  if (!canUseNetwork()) {
    renderOfflineBanner(true);
    if (offlineNote) {
      offlineNote.textContent = '📡 Offline-Modus: Es werden zwischengespeicherte Lernprofile & Matches angezeigt.';
      offlineNote.classList.remove('hidden');
    }
    renderStudyBuddyView();
    return;
  }

  if (offlineNote) offlineNote.classList.add('hidden');

  try {
    const [{ data: profilesData, error: profErr }, { data: matchesData, error: matchErr }] = await Promise.all([
      _supabase.from('study_buddy_profiles').select('*').order('updated_at', { ascending: false }).limit(200),
      _supabase.from('study_buddy_matches').select('*').or(`requester_email.ilike.${me},target_email.ilike.${me}`).order('updated_at', { ascending: false }).limit(150)
    ]);

    if (profErr && isNetworkError(profErr)) renderOfflineBanner(true);
    if (!profErr && Array.isArray(profilesData)) {
      buddyProfiles = profilesData;
      writeJsonCache(BUDDY_PROFILES_CACHE_KEY, profilesData);
    }
    if (!matchErr && Array.isArray(matchesData)) {
      buddyMatches = matchesData;
      writeJsonCache(BUDDY_MATCHES_CACHE_KEY, matchesData);
    }

    const emails = [...new Set([
      me,
      ...buddyProfiles.map((p) => String(p.user_email || '').toLowerCase()),
      ...buddyMatches.flatMap((m) => [String(m.requester_email || '').toLowerCase(), String(m.target_email || '').toLowerCase()])
    ].filter(Boolean))];

    if (emails.length > 0) {
      const [{ data: usersData }] = await Promise.all([
        _supabase.from('users').select('email, full_name, username, avatar_url, university').in('email', emails),
        prefetchStaffBadges(emails).catch(() => {})
      ]);
      buddyUsersMap = new Map();
      (usersData || []).forEach((u) => { if (u?.email) buddyUsersMap.set(String(u.email).toLowerCase(), u); });
    }
  } catch (err) {
    if (isNetworkError(err)) renderOfflineBanner(true);
  }
  renderStudyBuddyView();
}

export async function openStudyBuddyModal(initialTab = 'discover') {
  if (!state.currentUserEmail) {
    alert('Bitte logge dich zuerst ein, um den Study Buddy Finder zu nutzen.');
    return;
  }
  activeBuddyTab = ['discover', 'requests', 'profile'].includes(initialTab) ? initialTab : 'discover';
  const modal = ensureStudyBuddyModalInDom();
  lastFocusedBeforeBuddyModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  modal.classList.remove('hidden');
  await refreshStudyBuddyData(false);
  requestAnimationFrame(() => document.getElementById('sb-search-input')?.focus());
}

export function closeStudyBuddyModal() {
  document.getElementById('study-buddy-modal')?.classList.add('hidden');
  if (lastFocusedBeforeBuddyModal && lastFocusedBeforeBuddyModal.isConnected) lastFocusedBeforeBuddyModal.focus();
  lastFocusedBeforeBuddyModal = null;
}

export function setStudyBuddyTab(tab) {
  activeBuddyTab = ['discover', 'requests', 'profile'].includes(tab) ? tab : 'discover';
  renderStudyBuddyView();
}

export function setStudyBuddyFilter(kind, value) {
  if (kind === 'search') searchFilter = String(value || '');
  else if (kind === 'uni') uniFilter = String(value || 'all');
  else if (kind === 'style') styleFilter = String(value || 'all');
  else if (kind === 'avail') availFilter = String(value || 'all');
  renderStudyBuddyView();
}

export async function saveStudyBuddyProfile() {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  if (!me) return;
  const university = document.getElementById('sb-prof-uni')?.value || 'Universität Wien';
  const semesterRaw = parseInt(document.getElementById('sb-prof-semester')?.value || '', 10);
  const studyProgram = document.getElementById('sb-prof-program')?.value.trim() || '';
  const subjects = document.getElementById('sb-prof-subjects')?.value.trim() || '';
  const learningStyle = document.getElementById('sb-prof-style')?.value || 'mixed';
  const availability = document.getElementById('sb-prof-avail')?.value || 'flexible';
  const preferredLocation = document.getElementById('sb-prof-location')?.value.trim() || '';
  const goalNote = document.getElementById('sb-prof-goal')?.value.trim() || '';
  const isActive = Boolean(document.getElementById('sb-prof-active')?.checked);

  if (!studyProgram || !subjects) {
    alert('Bitte gib mindestens deinen Studiengang und deine Fächer an.');
    return;
  }
  if (!validateInputOrAlert(`${studyProgram} ${subjects} ${preferredLocation} ${goalNote}`)) return;
  if (!canUseNetwork()) {
    renderOfflineBanner(true);
    alert('📡 Offline: Dein Lernprofil kann nur mit Internetverbindung gespeichert werden.');
    return;
  }

  const payload = {
    user_email: me,
    university,
    study_program: studyProgram,
    semester: Number.isFinite(semesterRaw) ? semesterRaw : null,
    subjects,
    learning_style: learningStyle,
    availability,
    preferred_location: preferredLocation || null,
    goal_note: goalNote || null,
    is_active: isActive,
    updated_at: new Date().toISOString()
  };

  const { error } = await _supabase.from('study_buddy_profiles').upsert([payload], { onConflict: 'user_email' });
  if (error) {
    if (isNetworkError(error)) renderOfflineBanner(true);
    alert(`Fehler beim Speichern: ${error.message || 'Unbekannter Fehler'}`);
    return;
  }

  alert('Dein Study-Buddy-Profil wurde gespeichert! 🎯');
  activeBuddyTab = 'discover';
  await refreshStudyBuddyData(true);
}

export async function sendStudyBuddyRequest(targetEmail) {
  const me = String(state.currentUserEmail || '').trim().toLowerCase();
  const target = String(targetEmail || '').trim().toLowerCase();
  if (!me || !target || me === target) return;
  if (!canUseNetwork()) { renderOfflineBanner(true); alert('📡 Offline: Lern-Anfragen können nur online gesendet werden.'); return; }

  const intro = prompt(`Kurze Nachricht an @${target.split('@')[0]} (optional):`, 'Hi! Sollen wir zusammen lernen?');
  if (intro === null) return;
  const cleanIntro = String(intro || '').trim();
  if (cleanIntro && !validateInputOrAlert(cleanIntro)) return;

  const { error } = await _supabase.from('study_buddy_matches').insert([{
    id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') ? crypto.randomUUID() : `sb_${Date.now()}`,
    requester_email: me,
    target_email: target,
    status: 'pending',
    intro_message: cleanIntro || null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }]);

  if (error) {
    if (isNetworkError(error)) renderOfflineBanner(true);
    else if (/duplicate/i.test(error.message || '')) alert('Es existiert bereits eine Anfrage zwischen euch.');
    else alert(`Fehler: ${error.message || 'Unbekannt'}`);
    return;
  }
  await refreshStudyBuddyData(true);
}

export async function respondStudyBuddyRequest(matchId, nextStatus) {
  if (!matchId || !['accepted', 'declined'].includes(nextStatus)) return;
  if (!canUseNetwork()) { renderOfflineBanner(true); alert('📡 Offline: Aktion nur online möglich.'); return; }
  const { error } = await _supabase.from('study_buddy_matches').update({ status: nextStatus, updated_at: new Date().toISOString() }).eq('id', matchId);
  if (error) {
    if (isNetworkError(error)) renderOfflineBanner(true);
    alert(`Fehler: ${error.message || 'Unbekannt'}`);
    return;
  }
  await refreshStudyBuddyData(true);
}

export async function removeStudyBuddyRelation(matchId) {
  if (!matchId) return;
  if (!canUseNetwork()) { renderOfflineBanner(true); alert('📡 Offline: Aktion nur online möglich.'); return; }
  if (!confirm('Verbindung bzw. Anfrage wirklich entfernen?')) return;
  const { error } = await _supabase.from('study_buddy_matches').delete().eq('id', matchId);
  if (error) {
    if (isNetworkError(error)) renderOfflineBanner(true);
    alert(`Fehler: ${error.message || 'Unbekannt'}`);
    return;
  }
  await refreshStudyBuddyData(true);
}

export function openStudyBuddyDm(partnerEmail) {
  closeStudyBuddyModal();
  if (typeof window.openDirectMessageWith === 'function') window.openDirectMessageWith(partnerEmail);
}

window.openStudyBuddyModal = openStudyBuddyModal;
window.closeStudyBuddyModal = closeStudyBuddyModal;
window.refreshStudyBuddyData = refreshStudyBuddyData;
window.setStudyBuddyTab = setStudyBuddyTab;
window.setStudyBuddyFilter = setStudyBuddyFilter;
window.saveStudyBuddyProfile = saveStudyBuddyProfile;
window.sendStudyBuddyRequest = sendStudyBuddyRequest;
window.respondStudyBuddyRequest = respondStudyBuddyRequest;
window.removeStudyBuddyRelation = removeStudyBuddyRelation;
window.openStudyBuddyDm = openStudyBuddyDm;