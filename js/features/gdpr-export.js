// js/features/gdpr-export.js - DSGVO-Datenexport für persönliche Profildaten (Art. 15 & 20 DSGVO, Punkt 42)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner } from '../network.js';
import { getGdprExportLabel } from './gdpr-export-i18n.js';

const modalState = {
  isScanning: false,
  includeChats: true,
  includeActivity: true,
  includeLocal: true,
  lastExportPackage: null,
  lastStatusText: '',
  lastStatusType: 'info',
  lastFocusedEl: null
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

async function safeQuery(queryBuilderFn) {
  try {
    const res = await queryBuilderFn();
    if (res && !res.error) return res.data ?? [];
    return [];
  } catch (_e) {
    return [];
  }
}

async function safeSingle(queryBuilderFn) {
  try {
    const res = await queryBuilderFn();
    if (res && !res.error) return res.data ?? null;
    return null;
  } catch (_e) {
    return null;
  }
}

function collectLocalStorageSnapshot() {
  const result = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const lower = key.toLowerCase();
      if (lower.includes('auth-token') || lower.includes('supabase.auth') || lower.startsWith('sb-')) continue;
      if (lower.startsWith('pure_logic') || lower === 'preferred_lang' || lower === 'lang') {
        const raw = localStorage.getItem(key);
        try {
          result[key] = JSON.parse(raw);
        } catch (_e) {
          result[key] = raw;
        }
      }
    }
  } catch (_e) {}
  return result;
}

function buildSummaryCounts(pkg) {
  if (!pkg) return [];
  const d = pkg.data || {};
  return [
    { key: 'gdprCatProfile', count: (d.profile?.userRecord ? 1 : 0) + (d.profile?.authAccount ? 1 : 0) + (d.profile?.staffVerificationRequests?.length || 0) },
    { key: 'gdprCatPosts', count: (d.postsAndHighlights?.mediaPosts?.length || 0) + (d.postsAndHighlights?.storyHighlights?.length || 0) + (d.postsAndHighlights?.storyHighlightItems?.length || 0) },
    { key: 'gdprCatComments', count: (d.commentsAndPolls?.comments?.length || 0) + (d.commentsAndPolls?.createdPolls?.length || 0) + (d.commentsAndPolls?.pollVotes?.length || 0) },
    { key: 'gdprCatSocial', count: (d.social?.following?.length || 0) + (d.social?.followers?.length || 0) + (d.social?.crushes?.length || 0) },
    { key: 'gdprCatMessages', count: (d.messages?.directMessages?.length || 0) + (d.messages?.globalChatMessages?.length || 0) + (d.messages?.groupChatsCreated?.length || 0) + (d.messages?.groupChatMessages?.length || 0) },
    { key: 'gdprCatCampus', count: (d.campusActivity?.blackboardPosts?.length || 0) + (d.campusActivity?.campusEvents?.length || 0) + (d.campusActivity?.campusJobs?.length || 0) + (d.campusActivity?.jobBookmarks?.length || 0) + (d.campusActivity?.mensaMenus?.length || 0) + (d.campusActivity?.mensaVotes?.length || 0) + (d.campusActivity?.studyBuddyProfile ? 1 : 0) + (d.campusActivity?.studyBuddyMatches?.length || 0) + (d.campusActivity?.profReviews?.length || 0) + (d.campusActivity?.liveStreams?.length || 0) + (d.campusActivity?.livePodcastSpeakers?.length || 0) + (d.campusActivity?.liveChatMessages?.length || 0) + (d.campusActivity?.creatorViewEvents?.length || 0) },
    { key: 'gdprCatModeration', count: (d.moderation?.contentReports?.length || 0) + (d.moderation?.liveSanctions?.length || 0) + (d.moderation?.unbanAppeals?.length || 0) },
    { key: 'gdprCatFeedback', count: (d.feedback?.feedFeedback?.length || 0) + (d.feedback?.bugReports?.length || 0) },
    { key: 'gdprCatLocal', count: Object.keys(d.localBrowserData || {}).length }
  ];
}

async function gatherPersonalDataExport() {
  const email = String(state.currentUserEmail || '').trim();
  const emailLower = email.toLowerCase();

  let authAccount = null;
  try {
    const { data: authData } = await _supabase.auth.getUser();
    if (authData?.user) {
      authAccount = {
        id: authData.user.id,
        email: authData.user.email,
        created_at: authData.user.created_at,
        last_sign_in_at: authData.user.last_sign_in_at,
        email_confirmed_at: authData.user.email_confirmed_at,
        user_metadata: authData.user.user_metadata || {}
      };
    }
  } catch (_e) {}

  const [
    userRecord,
    staffVerificationRequests,
    mediaPosts,
    storyHighlights,
    comments,
    createdPolls,
    pollVotes,
    following,
    followers,
    crushes
  ] = await Promise.all([
    safeSingle(() => _supabase.from('users').select('*').ilike('email', emailLower).maybeSingle()),
    safeQuery(() => _supabase.from('staff_verification_requests').select('*').ilike('user_email', emailLower)),
    safeQuery(() => _supabase.from('media_posts').select('*').ilike('author_email', emailLower).order('created_at', { ascending: false })),
    safeQuery(() => _supabase.from('story_highlights').select('*').ilike('owner_email', emailLower).order('created_at', { ascending: false })),
    safeQuery(() => _supabase.from('comments').select('*').ilike('author_email', emailLower).order('created_at', { ascending: false })),
    safeQuery(() => _supabase.from('campus_polls').select('*').ilike('author_email', emailLower).order('created_at', { ascending: false })),
    safeQuery(() => _supabase.from('campus_poll_votes').select('*').ilike('voter_email', emailLower)),
    safeQuery(() => _supabase.from('follows').select('*').ilike('follower_email', emailLower)),
    safeQuery(() => _supabase.from('follows').select('*').ilike('following_email', emailLower)),
    safeQuery(() => _supabase.from('crushes').select('*').or(`sender_email.ilike.${emailLower},target_email.ilike.${emailLower}`))
  ]);

  let storyHighlightItems = [];
  if (Array.isArray(storyHighlights) && storyHighlights.length > 0) {
    const highlightIds = storyHighlights.map((h) => h.id).filter(Boolean);
    if (highlightIds.length > 0) {
      storyHighlightItems = await safeQuery(() => _supabase.from('story_highlight_items').select('*').in('highlight_id', highlightIds));
    }
  }

  let messages = { directMessages: [], globalChatMessages: [], groupChatsCreated: [], groupChatMessages: [] };
  if (modalState.includeChats) {
    const [directMessages, globalChatMessages, groupChatsCreated, groupChatMessages] = await Promise.all([
      safeQuery(() => _supabase.from('direct_messages').select('*').or(`sender_email.ilike.${emailLower},recipient_email.ilike.${emailLower}`).order('created_at', { ascending: false })),
      safeQuery(() => _supabase.from('global_messages').select('*').ilike('author_email', emailLower).order('created_at', { ascending: false })),
      safeQuery(() => _supabase.from('lecture_group_chats').select('*').ilike('created_by', emailLower)),
      safeQuery(() => _supabase.from('lecture_group_messages').select('*').ilike('sender_email', emailLower).order('created_at', { ascending: false }))
    ]);
    messages = { directMessages, globalChatMessages, groupChatsCreated, groupChatMessages };
  }

  let campusActivity = {
    blackboardPosts: [],
    campusEvents: [],
    campusJobs: [],
    jobBookmarks: [],
    mensaMenus: [],
    mensaVotes: [],
    studyBuddyProfile: null,
    studyBuddyMatches: [],
    profReviews: [],
    liveStreams: [],
    livePodcastSpeakers: [],
    liveChatMessages: [],
    creatorViewEvents: []
  };
  let moderation = { contentReports: [], liveSanctions: [], unbanAppeals: [] };
  let feedback = { feedFeedback: [], bugReports: [] };

  if (modalState.includeActivity) {
    const [
      blackboardPosts,
      campusEvents,
      campusJobs,
      jobBookmarks,
      mensaMenus,
      mensaVotes,
      studyBuddyProfile,
      studyBuddyMatches,
      profReviews,
      liveStreams,
      livePodcastSpeakers,
      liveChatMessages,
      creatorViewEvents,
      contentReports,
      liveSanctions,
      unbanAppeals,
      feedFeedback,
      bugReports
    ] = await Promise.all([
      safeQuery(() => _supabase.from('blackboard_posts').select('*').ilike('author_email', emailLower)),
      safeQuery(() => _supabase.from('campus_events').select('*').ilike('created_by', emailLower)),
      safeQuery(() => _supabase.from('campus_jobs').select('*').ilike('author_email', emailLower)),
      safeQuery(() => _supabase.from('campus_job_bookmarks').select('*').ilike('user_email', emailLower)),
      safeQuery(() => _supabase.from('mensa_menus').select('*').ilike('author_email', emailLower)),
      safeQuery(() => _supabase.from('mensa_menu_votes').select('*').ilike('user_email', emailLower)),
      safeSingle(() => _supabase.from('study_buddy_profiles').select('*').ilike('user_email', emailLower).maybeSingle()),
      safeQuery(() => _supabase.from('study_buddy_matches').select('*').or(`requester_email.ilike.${emailLower},target_email.ilike.${emailLower}`)),
      safeQuery(() => _supabase.from('prof_reviews').select('*').ilike('author_email', emailLower)),
      safeQuery(() => _supabase.from('live_streams').select('*').ilike('host_email', emailLower)),
      safeQuery(() => _supabase.from('live_podcast_speakers').select('*').ilike('speaker_email', emailLower)),
      safeQuery(() => _supabase.from('live_chat_messages').select('*').ilike('sender_email', emailLower)),
      safeQuery(() => _supabase.from('creator_view_events').select('*').ilike('viewer_email', emailLower).limit(250)),
      safeQuery(() => _supabase.from('moderation_reports').select('*').ilike('reporter_email', emailLower)),
      safeQuery(() => _supabase.from('live_stream_moderations').select('*').or(`target_email.ilike.${emailLower},moderator_email.ilike.${emailLower},host_email.ilike.${emailLower}`)),
      safeQuery(() => _supabase.from('live_stream_unban_appeals').select('*').ilike('appellant_email', emailLower)),
      safeQuery(() => _supabase.from('feed_feedback').select('*').ilike('user_email', emailLower)),
      safeQuery(() => _supabase.from('bug_reports').select('*').ilike('email', emailLower))
    ]);

    campusActivity = {
      blackboardPosts,
      campusEvents,
      campusJobs,
      jobBookmarks,
      mensaMenus,
      mensaVotes,
      studyBuddyProfile,
      studyBuddyMatches,
      profReviews,
      liveStreams,
      livePodcastSpeakers,
      liveChatMessages,
      creatorViewEvents
    };
    moderation = { contentReports, liveSanctions, unbanAppeals };
    feedback = { feedFeedback, bugReports };
  }

  const localBrowserData = modalState.includeLocal ? collectLocalStorageSnapshot() : {};

  return {
    exportMetadata: {
      platform: 'PURE LOGIC • GenZ Campus',
      legalBasis: 'DSGVO / GDPR Art. 15 (Auskunftsrecht) & Art. 20 (Datenübertragbarkeit)',
      exportedAt: new Date().toISOString(),
      accountEmail: emailLower,
      options: {
        includeChats: modalState.includeChats,
        includeActivity: modalState.includeActivity,
        includeLocal: modalState.includeLocal
      }
    },
    data: {
      profile: { authAccount, userRecord, staffVerificationRequests },
      postsAndHighlights: { mediaPosts, storyHighlights, storyHighlightItems },
      commentsAndPolls: { comments, createdPolls, pollVotes },
      social: { following, followers, crushes },
      messages,
      campusActivity,
      moderation,
      feedback,
      localBrowserData
    }
  };
}

function buildHumanReadableTxt(pkg) {
  const meta = pkg.exportMetadata;
  const d = pkg.data;
  const summary = buildSummaryCounts(pkg);
  const lines = [
    '========================================================================',
    `PURE LOGIC • GenZ Campus — ${getGdprExportLabel('gdprModalTitle')}`,
    '========================================================================',
    `Account: ${meta.accountEmail}`,
    `Export-Zeitpunkt: ${meta.exportedAt}`,
    `Rechtsgrundlage: ${meta.legalBasis}`,
    '',
    `--- ${getGdprExportLabel('gdprSummaryTitle')} ---`
  ];

  summary.forEach((row) => {
    lines.push(`- ${getGdprExportLabel(row.key)}: ${row.count}`);
  });

  const appendJsonSection = (title, value) => {
    lines.push('', `==================== ${title} ====================`);
    lines.push(JSON.stringify(value, null, 2));
  };

  appendJsonSection('PROFIL & VERIFIZIERUNG', d.profile);
  appendJsonSection('BEITRÄGE & STORY-HIGHLIGHTS', d.postsAndHighlights);
  appendJsonSection('KOMMENTARE & UMFRAGEN', d.commentsAndPolls);
  appendJsonSection('SOCIAL GRAPH (FOLLOWS & CRUSH)', d.social);
  if (meta.options.includeChats) appendJsonSection('NACHRICHTEN & CHATS', d.messages);
  if (meta.options.includeActivity) {
    appendJsonSection('CAMPUS-AKTIVITÄTEN', d.campusActivity);
    appendJsonSection('MODERATION & ENTBANNUNGSANTRÄGE', d.moderation);
    appendJsonSection('FEED-FEEDBACK & BUG-REPORTS', d.feedback);
  }
  if (meta.options.includeLocal) appendJsonSection('LOKALE BROWSER-DATEN', d.localBrowserData);

  return lines.join('\n');
}

function triggerFileDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getSafeFilenameBase() {
  const handle = String(state.currentUserEmail || 'user').split('@')[0].replace(/[^a-z0-9_-]/gi, '_');
  const datePart = new Date().toISOString().slice(0, 10);
  return `pure-logic-dsgvo-export_${handle}_${datePart}`;
}

function ensureModalDom() {
  let modal = document.getElementById('gdpr-export-modal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'gdpr-export-modal';
  modal.className = 'gdpr-modal-overlay hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'gdpr-modal-title');
  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeGdprExportModal();
  });

  document.body.appendChild(modal);
  return modal;
}

function renderModalContent() {
  const modal = ensureModalDom();
  const hasPkg = Boolean(modalState.lastExportPackage);
  const summaryRows = hasPkg ? buildSummaryCounts(modalState.lastExportPackage) : [];
  const statusClass = modalState.lastStatusType === 'error'
    ? 'is-error'
    : (modalState.lastStatusType === 'success' ? 'is-success' : 'is-info');

  const summaryHtml = hasPkg
    ? `
      <div class="gdpr-summary-box">
        <div class="gdpr-summary-title">${escapeHtml(getGdprExportLabel('gdprSummaryTitle'))}</div>
        <ul class="gdpr-summary-list">
          ${summaryRows.map((row) => `
            <li>
              <span>${escapeHtml(getGdprExportLabel(row.key))}</span>
              <strong>${row.count}</strong>
            </li>
          `).join('')}
        </ul>
      </div>
    `
    : '';

  const downloadActionsHtml = hasPkg
    ? `
      <div class="gdpr-download-actions">
        <button type="button" id="gdpr-download-json-btn" class="btn gdpr-download-btn">${escapeHtml(getGdprExportLabel('gdprDownloadJsonBtn'))}</button>
        <button type="button" id="gdpr-download-txt-btn" class="btn btn-secondary gdpr-download-btn">${escapeHtml(getGdprExportLabel('gdprDownloadTxtBtn'))}</button>
      </div>
    `
    : '';

  modal.innerHTML = `
    <div class="container-box gdpr-modal-shell">
      <div class="gdpr-modal-header">
        <div>
          <h3 id="gdpr-modal-title" class="gdpr-modal-title">${escapeHtml(getGdprExportLabel('gdprModalTitle'))}</h3>
          <p class="gdpr-modal-subtitle">${escapeHtml(getGdprExportLabel('gdprModalSubtitle'))}</p>
        </div>
        <button type="button" id="gdpr-modal-close-btn" class="gdpr-close-btn" aria-label="${escapeHtml(getGdprExportLabel('closeBtn'))}">✕</button>
      </div>

      <div class="gdpr-options-box">
        <label class="gdpr-option-row">
          <input type="checkbox" id="gdpr-opt-chats" ${modalState.includeChats ? 'checked' : ''} ${modalState.isScanning ? 'disabled' : ''}>
          <span>${escapeHtml(getGdprExportLabel('gdprIncludeChatsLabel'))}</span>
        </label>
        <label class="gdpr-option-row">
          <input type="checkbox" id="gdpr-opt-activity" ${modalState.includeActivity ? 'checked' : ''} ${modalState.isScanning ? 'disabled' : ''}>
          <span>${escapeHtml(getGdprExportLabel('gdprIncludeActivityLabel'))}</span>
        </label>
        <label class="gdpr-option-row">
          <input type="checkbox" id="gdpr-opt-local" ${modalState.includeLocal ? 'checked' : ''} ${modalState.isScanning ? 'disabled' : ''}>
          <span>${escapeHtml(getGdprExportLabel('gdprIncludeLocalLabel'))}</span>
        </label>
      </div>

      <button type="button" id="gdpr-start-scan-btn" class="btn gdpr-scan-btn" ${modalState.isScanning ? 'disabled' : ''}>
        ${escapeHtml(getGdprExportLabel(modalState.isScanning ? 'gdprScanningStatus' : 'gdprStartScanBtn'))}
      </button>

      ${modalState.lastStatusText ? `<div class="gdpr-status-box ${statusClass}" role="status" aria-live="polite">${escapeHtml(modalState.lastStatusText)}</div>` : ''}

      ${summaryHtml}
      ${downloadActionsHtml}

      <p class="gdpr-privacy-note">${escapeHtml(getGdprExportLabel('gdprPrivacyNote'))}</p>
    </div>
  `;

  modal.querySelector('#gdpr-modal-close-btn')?.addEventListener('click', closeGdprExportModal);

  modal.querySelector('#gdpr-opt-chats')?.addEventListener('change', (e) => {
    modalState.includeChats = Boolean(e.target.checked);
    modalState.lastExportPackage = null;
  });
  modal.querySelector('#gdpr-opt-activity')?.addEventListener('change', (e) => {
    modalState.includeActivity = Boolean(e.target.checked);
    modalState.lastExportPackage = null;
  });
  modal.querySelector('#gdpr-opt-local')?.addEventListener('change', (e) => {
    modalState.includeLocal = Boolean(e.target.checked);
    modalState.lastExportPackage = null;
  });

  modal.querySelector('#gdpr-start-scan-btn')?.addEventListener('click', runGdprScan);

  modal.querySelector('#gdpr-download-json-btn')?.addEventListener('click', () => {
    if (!modalState.lastExportPackage) return;
    triggerFileDownload(
      JSON.stringify(modalState.lastExportPackage, null, 2),
      `${getSafeFilenameBase()}.json`,
      'application/json;charset=utf-8'
    );
    modalState.lastStatusText = getGdprExportLabel('gdprDownloadedMsg');
    modalState.lastStatusType = 'success';
    renderModalContent();
  });

  modal.querySelector('#gdpr-download-txt-btn')?.addEventListener('click', () => {
    if (!modalState.lastExportPackage) return;
    triggerFileDownload(
      buildHumanReadableTxt(modalState.lastExportPackage),
      `${getSafeFilenameBase()}.txt`,
      'text/plain;charset=utf-8'
    );
    modalState.lastStatusText = getGdprExportLabel('gdprDownloadedMsg');
    modalState.lastStatusType = 'success';
    renderModalContent();
  });
}

async function runGdprScan() {
  if (modalState.isScanning) return;
  if (!state.currentUserEmail) {
    modalState.lastStatusText = getGdprExportLabel('gdprLoginRequired');
    modalState.lastStatusType = 'error';
    renderModalContent();
    return;
  }
  if (!isDeviceOnline()) {
    renderOfflineBanner(true);
    modalState.lastStatusText = getGdprExportLabel('gdprOfflineError');
    modalState.lastStatusType = 'error';
    renderModalContent();
    return;
  }

  modalState.isScanning = true;
  modalState.lastStatusText = getGdprExportLabel('gdprScanningStatus');
  modalState.lastStatusType = 'info';
  renderModalContent();

  try {
    modalState.lastExportPackage = await gatherPersonalDataExport();
    modalState.lastStatusText = getGdprExportLabel('gdprReadyStatus');
    modalState.lastStatusType = 'success';
  } catch (err) {
    console.error('DSGVO-Export Fehler:', err);
    modalState.lastStatusText = err?.message || 'Datenexport fehlgeschlagen.';
    modalState.lastStatusType = 'error';
  } finally {
    modalState.isScanning = false;
    renderModalContent();
  }
}

export function openGdprExportModal() {
  if (!state.currentUserEmail) {
    alert(getGdprExportLabel('gdprLoginRequired'));
    return;
  }

  modalState.lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  modalState.lastStatusText = '';
  modalState.lastExportPackage = null;
  const modal = ensureModalDom();
  renderModalContent();
  modal.classList.remove('hidden');

  const focusTarget = modal.querySelector('#gdpr-start-scan-btn, #gdpr-modal-close-btn');
  if (focusTarget instanceof HTMLElement) requestAnimationFrame(() => focusTarget.focus());
}

export function closeGdprExportModal() {
  const modal = document.getElementById('gdpr-export-modal');
  if (modal) modal.classList.add('hidden');
  if (modalState.lastFocusedEl && modalState.lastFocusedEl.isConnected) modalState.lastFocusedEl.focus();
  modalState.lastFocusedEl = null;
}

export function refreshGdprExportLanguage() {
  const modal = document.getElementById('gdpr-export-modal');
  if (modal && !modal.classList.contains('hidden')) renderModalContent();
}

window.openGdprExportModal = openGdprExportModal;
window.closeGdprExportModal = closeGdprExportModal;
window.refreshGdprExportLanguage = refreshGdprExportLanguage;