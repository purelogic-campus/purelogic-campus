// js/features/moderation-log.js - Punkt 36: Moderations-Log für gemeldete Beiträge und Kommentare
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { prefetchStaffBadges, renderStaffBadgeHtml } from './staff-verification.js';

const REPORTS_CACHE_KEY = 'pure_logic_mod_reports_cache_v1';
const LOGS_CACHE_KEY = 'pure_logic_mod_logs_cache_v1';

let pendingReportTarget = null;
let cachedReports = [];
let cachedLogs = [];
let currentAdminSubTab = 'reports'; // 'reports' | 'logs'
let currentStatusFilter = 'all';    // 'all' | 'open' | 'in_review' | 'resolved' | 'dismissed'
let currentTypeFilter = 'all';      // 'all' | 'post' | 'comment'
let currentSearchTerm = '';
let isAdminRoleCache = null;

function getLangCode() {
    try {
        return (
            localStorage.getItem('pure_logic_lang') ||
            localStorage.getItem('preferred_lang') ||
            localStorage.getItem('lang') ||
            'de'
        ).toLowerCase();
    } catch (_e) {
        return 'de';
    }
}

function tMod(key, fallback) {
    const lang = getLangCode();
    const dict = window.translations?.[lang] || window.translations?.de || {};
    return dict[key] || fallback;
}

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

function sanitizeMediaUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    if (raw.startsWith('https://') || raw.startsWith('http://') || raw.startsWith('data:image/')) {
        return raw;
    }
    return '';
}

function readCache(key) {
    try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
        return [];
    }
}

function writeCache(key, data) {
    try {
        if (!Array.isArray(data)) return;
        localStorage.setItem(key, JSON.stringify(data.slice(0, 120)));
    } catch (_e) {}
}

function formatDateTime(iso) {
    if (!iso) return '-';
    try {
        return new Date(iso).toLocaleString('de-AT', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    } catch (_e) {
        return String(iso);
    }
}

function getReasonLabel(reason) {
    const map = {
        hate_speech: tMod('modReasonHateSpeech', 'Hassrede / Diskriminierung'),
        harassment: tMod('modReasonHarassment', 'Belästigung / Mobbing'),
        spam: tMod('modReasonSpam', 'Spam / Werbung / Betrug'),
        inappropriate: tMod('modReasonInappropriate', 'Unangemessene Inhalte / Gewalt'),
        misinformation: tMod('modReasonMisinformation', 'Falschinformation'),
        other: tMod('modReasonOther', 'Sonstiger Verstoß')
    };
    return map[reason] || reason || map.other;
}

function getStatusMeta(status) {
    switch (status) {
        case 'in_review':
            return { label: tMod('modStatusInReview', 'In Prüfung'), cls: 'mod-status-pill--review' };
        case 'resolved':
            return { label: tMod('modStatusResolved', 'Erledigt'), cls: 'mod-status-pill--resolved' };
        case 'dismissed':
            return { label: tMod('modStatusDismissed', 'Abgewiesen'), cls: 'mod-status-pill--dismissed' };
        case 'open':
        default:
            return { label: tMod('modStatusOpen', 'Offen'), cls: 'mod-status-pill--open' };
    }
}

function getActionLabel(action) {
    const map = {
        reported: tMod('modActionReported', 'Inhalt gemeldet'),
        status_changed: tMod('modActionStatusChanged', 'Status geändert'),
        content_deleted: tMod('modActionContentDeleted', 'Inhalt entfernt & erledigt'),
        report_resolved: tMod('modActionResolved', 'Meldung erledigt'),
        report_dismissed: tMod('modActionDismissed', 'Meldung abgewiesen'),
        note_updated: tMod('modActionNoteUpdated', 'Admin-Vermerk gespeichert')
    };
    return map[action] || action || '-';
}

async function checkIsAdminUser() {
    const email = (state.currentUserEmail || '').trim().toLowerCase();
    if (!email) return false;
    if (email === 'office@pure-logic.at' || email.includes('admin')) {
        isAdminRoleCache = true;
        return true;
    }
    if (isAdminRoleCache === true) return true;

    try {
        const { data } = await _supabase
            .from('users')
            .select('is_admin')
            .eq('email', state.currentUserEmail)
            .maybeSingle();

        isAdminRoleCache = !!data?.is_admin;
        return isAdminRoleCache;
    } catch (_e) {
        return false;
    }
}

/**
 * Öffnet das Melde-Modal für einen Beitrag ('post') oder Kommentar ('comment').
 */
export function openContentReportModal(payload = {}) {
    if (!state.currentUserEmail) {
        alert(tMod('modLoginRequired', 'Bitte logge dich ein, um Inhalte zu melden.'));
        return;
    }

    const targetType = payload.targetType === 'comment' ? 'comment' : 'post';
    const targetId = String(payload.targetId || '').trim();
    if (!targetId) return;

    pendingReportTarget = {
        targetType,
        targetId,
        postId: String(payload.postId || targetId).trim(),
        authorEmail: String(payload.authorEmail || 'unbekannt@uni.at').trim(),
        contentPreview: String(payload.contentPreview || '').trim(),
        mediaUrl: sanitizeMediaUrl(payload.mediaUrl || '')
    };

    const modal = document.getElementById('content-report-modal');
    if (!modal) return;

    const previewBox = document.getElementById('content-report-preview');
    const reasonSelect = document.getElementById('content-report-reason');
    const detailsInput = document.getElementById('content-report-details');
    const msgBox = document.getElementById('content-report-msg');

    if (reasonSelect) reasonSelect.value = 'hate_speech';
    if (detailsInput) detailsInput.value = '';
    if (msgBox) {
        msgBox.classList.add('hidden');
        msgBox.textContent = '';
    }

    if (previewBox) {
        const typeBadge = targetType === 'comment'
            ? tMod('modTypeComment', 'Kommentar')
            : tMod('modTypePost', 'Beitrag');
        const snippet = pendingReportTarget.contentPreview
            ? escapeHtml(pendingReportTarget.contentPreview.slice(0, 180))
            : tMod('modNoTextSnapshot', '(Medienbeitrag ohne Beschreibung)');
        previewBox.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
                <span class="campus-badge warning">${escapeHtml(typeBadge)}</span>
                <span style="font-size:11px; color:var(--text-muted);">${escapeHtml(pendingReportTarget.authorEmail)}</span>
            </div>
            <div style="font-size:12px; color:var(--text); line-height:1.4; word-break:break-word;">${snippet}</div>
        `;
    }

    modal.classList.remove('hidden');
    requestAnimationFrame(() => {
        if (reasonSelect instanceof HTMLElement) reasonSelect.focus();
    });
}

export function closeContentReportModal() {
    const modal = document.getElementById('content-report-modal');
    if (modal) modal.classList.add('hidden');
    pendingReportTarget = null;
}

function showContentReportModalMsg(text, isError = false) {
    const msgBox = document.getElementById('content-report-msg');
    if (!msgBox) return;
    msgBox.textContent = text;
    msgBox.classList.remove('hidden');
    msgBox.style.background = isError ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)';
    msgBox.style.color = isError ? 'var(--danger)' : 'var(--success)';
    msgBox.style.border = isError
        ? '1px solid rgba(239, 68, 68, 0.35)'
        : '1px solid rgba(16, 185, 129, 0.35)';
}

/**
 * Sendet die Meldung an Supabase und schreibt einen initialen Eintrag in moderation_logs.
 */
export async function submitContentReport() {
    if (!state.currentUserEmail || !pendingReportTarget) return;

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        showContentReportModalMsg(
            tMod('modOfflineReportError', 'Du bist aktuell offline. Meldungen können nur mit Internetverbindung gesendet werden.'),
            true
        );
        return;
    }

    const reason = document.getElementById('content-report-reason')?.value || 'other';
    const details = (document.getElementById('content-report-details')?.value || '').trim();
    const submitBtn = document.getElementById('content-report-submit-btn');

    if (details.length > 800) {
        showContentReportModalMsg(
            tMod('modDetailsTooLong', 'Bitte beschränke deine Begründung auf maximal 800 Zeichen.'),
            true
        );
        return;
    }

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = tMod('modSubmitting', 'Wird gesendet... ⏳');
    }

    try {
        // Doppel-Meldung derselben Person für denselben offenen Inhalt vermeiden
        const { data: existingOpen } = await _supabase
            .from('moderation_reports')
            .select('id')
            .eq('target_type', pendingReportTarget.targetType)
            .eq('target_id', pendingReportTarget.targetId)
            .eq('reporter_email', state.currentUserEmail)
            .in('status', ['open', 'in_review'])
            .maybeSingle();

        if (existingOpen?.id) {
            showContentReportModalMsg(
                tMod('modAlreadyReported', 'Du hast diesen Inhalt bereits gemeldet. Unser Moderationsteam prüft den Fall.'),
                true
            );
            return;
        }

        const reportId = crypto.randomUUID();
        const nowIso = new Date().toISOString();
        const snapshot = pendingReportTarget.contentPreview
            ? pendingReportTarget.contentPreview.slice(0, 500)
            : '';

        const { error: insertErr } = await _supabase
            .from('moderation_reports')
            .insert([{
                id: reportId,
                target_type: pendingReportTarget.targetType,
                target_id: pendingReportTarget.targetId,
                post_id: pendingReportTarget.postId,
                reported_author_email: pendingReportTarget.authorEmail,
                reporter_email: state.currentUserEmail,
                reason,
                details: details || null,
                content_snapshot: snapshot || null,
                content_media_url: pendingReportTarget.mediaUrl || null,
                status: 'open',
                created_at: nowIso,
                updated_at: nowIso
            }]);

        if (insertErr) throw insertErr;

        // Audit-Log-Eintrag schreiben
        const { error: logErr } = await _supabase
            .from('moderation_logs')
            .insert([{
                id: crypto.randomUUID(),
                report_id: reportId,
                target_type: pendingReportTarget.targetType,
                target_id: pendingReportTarget.targetId,
                target_author_email: pendingReportTarget.authorEmail,
                action: 'reported',
                previous_status: null,
                new_status: 'open',
                actor_email: state.currentUserEmail,
                note: details ? `${getReasonLabel(reason)}: ${details}` : getReasonLabel(reason),
                content_snapshot: snapshot || null,
                created_at: nowIso
            }]);

        if (logErr) {
            console.warn('Moderations-Log Insert Hinweis:', logErr);
        }

        showContentReportModalMsg(
            tMod('modReportSuccess', 'Danke für deine Meldung! Der Vorfall wurde im Moderations-Log protokolliert und wird geprüft. 🛡️'),
            false
        );

        const adminTab = document.getElementById('tab-admin');
        if (adminTab && !adminTab.classList.contains('hidden')) {
            await loadModerationLogAdminPanel();
        }

        setTimeout(() => {
            closeContentReportModal();
        }, 1400);
    } catch (err) {
        console.error('Fehler beim Melden des Inhalts:', err);
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
            showContentReportModalMsg(
                tMod('modOfflineReportError', 'Verbindungsfehler beim Senden der Meldung. Bitte versuche es erneut.'),
                true
            );
        } else {
            showContentReportModalMsg(
                `${tMod('modReportError', 'Meldung konnte nicht gespeichert werden')}: ${err.message || 'Unbekannter Fehler'}`,
                true
            );
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = tMod('modSubmitBtn', 'Meldung absenden 🚨');
        }
    }
}

/**
 * Lädt Meldungen und Moderations-Log für das Admin-Dashboard (#admin-moderation-log-section).
 */
export async function loadModerationLogAdminPanel() {
    const container = document.getElementById('admin-moderation-log-section');
    if (!container) return;

    const isAdmin = await checkIsAdminUser();
    if (!isAdmin) {
        container.innerHTML = '';
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        cachedReports = readCache(REPORTS_CACHE_KEY);
        cachedLogs = readCache(LOGS_CACHE_KEY);
        renderAdminModerationSection(container, { isOfflineFallback: true });
        return;
    }

    container.innerHTML = `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
            <h4 style="font-size:13px; font-weight:800; color:var(--admin); margin:0;">🛡️ ${escapeHtml(tMod('modAdminTitle', 'Moderations-Log (Beiträge & Kommentare)'))}</h4>
        </div>
        <p style="font-size:11px; color:var(--text-muted); margin:0;">${escapeHtml(tMod('modAdminLoading', 'Lade Meldungen und Moderations-Log... ⏳'))}</p>
    `;

    try {
        const [reportsRes, logsRes] = await Promise.all([
            _supabase
                .from('moderation_reports')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(120),
            _supabase
                .from('moderation_logs')
                .select('*')
                .order('created_at', { ascending: false })
                .limit(150)
        ]);

        if (reportsRes.error) throw reportsRes.error;
        if (logsRes.error) throw logsRes.error;

        cachedReports = Array.isArray(reportsRes.data) ? reportsRes.data : [];
        cachedLogs = Array.isArray(logsRes.data) ? logsRes.data : [];

        writeCache(REPORTS_CACHE_KEY, cachedReports);
        writeCache(LOGS_CACHE_KEY, cachedLogs);

        const emailsToPrefetch = new Set();
        cachedReports.forEach((r) => {
            if (r.reported_author_email) emailsToPrefetch.add(r.reported_author_email);
            if (r.reporter_email) emailsToPrefetch.add(r.reporter_email);
        });
        cachedLogs.forEach((l) => {
            if (l.target_author_email) emailsToPrefetch.add(l.target_author_email);
            if (l.actor_email) emailsToPrefetch.add(l.actor_email);
        });
        if (emailsToPrefetch.size > 0) {
            await prefetchStaffBadges(Array.from(emailsToPrefetch));
        }

        renderAdminModerationSection(container, { isOfflineFallback: false });
    } catch (err) {
        console.error('Fehler beim Laden des Moderations-Logs:', err);
        const offline = isNetworkError(err);
        if (offline) {
            renderOfflineBanner(true);
            cachedReports = readCache(REPORTS_CACHE_KEY);
            cachedLogs = readCache(LOGS_CACHE_KEY);
            renderAdminModerationSection(container, { isOfflineFallback: true });
            return;
        }
        container.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
                <h4 style="font-size:13px; font-weight:800; color:var(--admin); margin:0;">🛡️ ${escapeHtml(tMod('modAdminTitle', 'Moderations-Log (Beiträge & Kommentare)'))}</h4>
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.loadModerationLogAdminPanel()">🔄</button>
            </div>
            <p style="font-size:11px; color:var(--danger); margin:0;">
                ${escapeHtml(tMod('modAdminLoadError', 'Moderations-Log konnte nicht geladen werden. Stelle sicher, dass die Tabellen moderation_reports & moderation_logs angelegt sind.'))}
            </p>
        `;
    }
}

function filterReportsList() {
    const q = currentSearchTerm.trim().toLowerCase();
    return cachedReports.filter((r) => {
        if (currentStatusFilter !== 'all' && r.status !== currentStatusFilter) return false;
        if (currentTypeFilter !== 'all' && r.target_type !== currentTypeFilter) return false;
        if (!q) return true;
        const haystack = [
            r.reported_author_email,
            r.reporter_email,
            r.reason,
            getReasonLabel(r.reason),
            r.details,
            r.content_snapshot,
            r.admin_note,
            r.target_id
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });
}

function filterLogsList() {
    const q = currentSearchTerm.trim().toLowerCase();
    return cachedLogs.filter((l) => {
        if (currentTypeFilter !== 'all' && l.target_type !== currentTypeFilter) return false;
        if (!q) return true;
        const haystack = [
            l.actor_email,
            l.target_author_email,
            l.action,
            getActionLabel(l.action),
            l.note,
            l.content_snapshot,
            l.target_id,
            l.new_status
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });
}

function renderAdminModerationSection(container, { isOfflineFallback = false } = {}) {
    const openCount = cachedReports.filter((r) => r.status === 'open').length;
    const reviewCount = cachedReports.filter((r) => r.status === 'in_review').length;
    const resolvedCount = cachedReports.filter((r) => r.status === 'resolved').length;

    const offlineNoticeHtml = isOfflineFallback
        ? `
        <div class="offline-fallback-box" style="margin: 0 0 10px 0;">
            <div class="offline-fallback-title">📡 Offline-Ansicht (Moderations-Cache)</div>
            <div class="offline-fallback-desc">Du bist aktuell offline. Änderungen an Meldungen können erst wieder online durchgeführt werden.</div>
        </div>
        `
        : '';

    const reportsTabActive = currentAdminSubTab === 'reports';
    const logsTabActive = currentAdminSubTab === 'logs';

    const filteredReports = filterReportsList();
    const filteredLogs = filterLogsList();

    let bodyHtml = '';

    if (reportsTabActive) {
        if (filteredReports.length === 0) {
            bodyHtml = `<p class="mod-empty-hint">${escapeHtml(tMod('modNoMatchingReports', 'Keine gemeldeten Beiträge oder Kommentare für diesen Filter gefunden.'))}</p>`;
        } else {
            bodyHtml = `<div class="mod-cards-stack">${filteredReports.map(renderReportCardHtml).join('')}</div>`;
        }
    } else {
        if (filteredLogs.length === 0) {
            bodyHtml = `<p class="mod-empty-hint">${escapeHtml(tMod('modNoMatchingLogs', 'Noch keine Einträge im Moderations-Log vorhanden.'))}</p>`;
        } else {
            bodyHtml = `<div class="mod-cards-stack">${filteredLogs.map(renderLogEntryHtml).join('')}</div>`;
        }
    }

    container.innerHTML = `
        <div class="mod-admin-header">
            <div>
                <h4 style="font-size:13px; font-weight:800; color:var(--admin); margin:0;">🛡️ ${escapeHtml(tMod('modAdminTitle', 'Moderations-Log (Beiträge & Kommentare)'))}</h4>
                <p style="font-size:11px; color:var(--text-muted); margin:2px 0 0 0;">
                    Offen: <strong>${openCount}</strong> • In Prüfung: <strong>${reviewCount}</strong> • Erledigt: <strong>${resolvedCount}</strong> • Log-Einträge: <strong>${cachedLogs.length}</strong>
                </p>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.loadModerationLogAdminPanel()" aria-label="Moderations-Log aktualisieren">🔄 Aktualisieren</button>
        </div>

        ${offlineNoticeHtml}

        <div class="mod-subtabs-row" role="tablist" aria-label="Moderations-Ansichten">
            <button type="button" role="tab" aria-selected="${reportsTabActive}" class="mod-subtab-btn ${reportsTabActive ? 'active' : ''}" onclick="window.setModerationLogTab('reports')">
                📋 Meldungen (${cachedReports.length})
            </button>
            <button type="button" role="tab" aria-selected="${logsTabActive}" class="mod-subtab-btn ${logsTabActive ? 'active' : ''}" onclick="window.setModerationLogTab('logs')">
                📜 Audit-Log (${cachedLogs.length})
            </button>
        </div>

        <div class="mod-filter-controls">
            <input type="search" id="mod-admin-search-input" value="${escapeHtml(currentSearchTerm)}" placeholder="${escapeHtml(tMod('modSearchPlaceholder', '🔍 Nach Autor, Melder, Inhalt oder Grund suchen...'))}" aria-label="Moderations-Log durchsuchen" oninput="window.setModerationSearchTerm(this.value)">
            <div class="mod-filter-row">
                <select id="mod-admin-type-filter" aria-label="Nach Inhaltstyp filtern" onchange="window.setModerationTypeFilter(this.value)">
                    <option value="all" ${currentTypeFilter === 'all' ? 'selected' : ''}>Alle Typen</option>
                    <option value="post" ${currentTypeFilter === 'post' ? 'selected' : ''}>📸 Beiträge</option>
                    <option value="comment" ${currentTypeFilter === 'comment' ? 'selected' : ''}>💬 Kommentare</option>
                </select>
                ${reportsTabActive ? `
                <select id="mod-admin-status-filter" aria-label="Nach Status filtern" onchange="window.setModerationStatusFilter(this.value)">
                    <option value="all" ${currentStatusFilter === 'all' ? 'selected' : ''}>Alle Status</option>
                    <option value="open" ${currentStatusFilter === 'open' ? 'selected' : ''}>🔴 Offen</option>
                    <option value="in_review" ${currentStatusFilter === 'in_review' ? 'selected' : ''}>🟡 In Prüfung</option>
                    <option value="resolved" ${currentStatusFilter === 'resolved' ? 'selected' : ''}>🟢 Erledigt</option>
                    <option value="dismissed" ${currentStatusFilter === 'dismissed' ? 'selected' : ''}>⚪ Abgewiesen</option>
                </select>
                ` : ''}
            </div>
        </div>

        ${bodyHtml}
    `;
}

function renderReportCardHtml(report) {
    const statusMeta = getStatusMeta(report.status);
    const typeLabel = report.target_type === 'comment' ? '💬 Kommentar' : '📸 Beitrag';
    const mediaUrl = sanitizeMediaUrl(report.content_media_url || '');
    const authorBadge = renderStaffBadgeHtml(report.reported_author_email, { compact: true, clickable: false });
    const safeId = escapeHtml(report.id);

    return `
        <article class="mod-report-card" data-report-id="${safeId}">
            <div class="mod-report-top">
                <div class="mod-report-badges">
                    <span class="campus-badge">${escapeHtml(typeLabel)}</span>
                    <span class="mod-status-pill ${statusMeta.cls}">${escapeHtml(statusMeta.label)}</span>
                    <span class="campus-badge accent">${escapeHtml(getReasonLabel(report.reason))}</span>
                </div>
                <span class="mod-timestamp">${escapeHtml(formatDateTime(report.created_at))}</span>
            </div>

            <div class="mod-report-parties">
                <div>
                    <strong>Autor:</strong>
                    <button type="button" class="mod-user-link" onclick="window.openPublicProfile && window.openPublicProfile('${escapeHtml(report.reported_author_email)}')">${escapeHtml(report.reported_author_email)}</button>
                    ${authorBadge}
                </div>
                <div>
                    <strong>Gemeldet von:</strong>
                    <button type="button" class="mod-user-link" onclick="window.openPublicProfile && window.openPublicProfile('${escapeHtml(report.reporter_email)}')">${escapeHtml(report.reporter_email)}</button>
                </div>
            </div>

            ${report.content_snapshot ? `
                <div class="mod-snapshot-box">
                    <div class="mod-snapshot-label">Gemeldeter Inhalt (Snapshot):</div>
                    <div class="mod-snapshot-text">${escapeHtml(report.content_snapshot)}</div>
                </div>
            ` : ''}

            ${mediaUrl ? `
                <div class="mod-media-preview-row">
                    <a href="${escapeHtml(mediaUrl)}" target="_blank" rel="noopener noreferrer" class="mod-media-link">🖼️ Gemeldetes Medium ansehen ↗</a>
                </div>
            ` : ''}

            ${report.details ? `
                <div class="mod-details-box">
                    <strong>Begründung des Melders:</strong> ${escapeHtml(report.details)}
                </div>
            ` : ''}

            ${report.reviewed_by ? `
                <div class="mod-review-meta">
                    Geprüft von <strong>${escapeHtml(report.reviewed_by)}</strong> am ${escapeHtml(formatDateTime(report.reviewed_at))}
                    ${report.resolution_action ? ` • Maßnahme: <strong>${escapeHtml(getActionLabel(report.resolution_action))}</strong>` : ''}
                </div>
            ` : ''}

            <div class="mod-note-row">
                <input type="text" id="mod-admin-note-${safeId}" value="${escapeHtml(report.admin_note || '')}" placeholder="Internen Moderations-Vermerk eingeben..." aria-label="Interner Moderations-Vermerk">
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.saveModerationReportNote('${safeId}')">💾 Vermerk</button>
            </div>

            <div class="mod-actions-row">
                ${report.status !== 'in_review' ? `
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.updateModerationReportStatus('${safeId}', 'in_review', 'status_changed')">👁️ In Prüfung</button>
                ` : ''}
                ${report.status !== 'resolved' ? `
                    <button type="button" class="btn btn-sm danger" onclick="window.deleteReportedContentAndResolve('${safeId}')">🗑️ Inhalt löschen &amp; Erledigen</button>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.updateModerationReportStatus('${safeId}', 'resolved', 'report_resolved')">✅ Erledigt</button>
                ` : ''}
                ${report.status !== 'dismissed' ? `
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.updateModerationReportStatus('${safeId}', 'dismissed', 'report_dismissed')">✖️ Abweisen</button>
                ` : ''}
            </div>
        </article>
    `;
}

function renderLogEntryHtml(entry) {
    const typeLabel = entry.target_type === 'comment'
        ? '💬 Kommentar'
        : (entry.target_type === 'post' ? '📸 Beitrag' : '⚙️ System');

    return `
        <div class="mod-log-entry">
            <div class="mod-log-entry-head">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                    <span class="campus-badge">${escapeHtml(typeLabel)}</span>
                    <strong style="font-size:12px; color:var(--text);">${escapeHtml(getActionLabel(entry.action))}</strong>
                    ${entry.new_status ? `<span class="mod-status-pill ${getStatusMeta(entry.new_status).cls}">${escapeHtml(getStatusMeta(entry.new_status).label)}</span>` : ''}
                </div>
                <span class="mod-timestamp">${escapeHtml(formatDateTime(entry.created_at))}</span>
            </div>
            <div class="mod-log-entry-meta">
                <span>Akteur: <strong>${escapeHtml(entry.actor_email)}</strong></span>
                ${entry.target_author_email ? ` • <span>Autor: <strong>${escapeHtml(entry.target_author_email)}</strong></span>` : ''}
            </div>
            ${entry.note ? `<div class="mod-log-entry-note">${escapeHtml(entry.note)}</div>` : ''}
            ${entry.content_snapshot ? `<div class="mod-log-entry-snapshot">„${escapeHtml(entry.content_snapshot.slice(0, 140))}“</div>` : ''}
        </div>
    `;
}

window.setModerationLogTab = function(tabName) {
    currentAdminSubTab = tabName === 'logs' ? 'logs' : 'reports';
    const container = document.getElementById('admin-moderation-log-section');
    if (container) {
        renderAdminModerationSection(container, { isOfflineFallback: !isDeviceOnline() });
    }
};

window.setModerationStatusFilter = function(statusVal) {
    currentStatusFilter = statusVal || 'all';
    const container = document.getElementById('admin-moderation-log-section');
    if (container) {
        renderAdminModerationSection(container, { isOfflineFallback: !isDeviceOnline() });
    }
};

window.setModerationTypeFilter = function(typeVal) {
    currentTypeFilter = typeVal || 'all';
    const container = document.getElementById('admin-moderation-log-section');
    if (container) {
        renderAdminModerationSection(container, { isOfflineFallback: !isDeviceOnline() });
    }
};

window.setModerationSearchTerm = function(term) {
    currentSearchTerm = String(term || '');
    const container = document.getElementById('admin-moderation-log-section');
    if (container) {
        renderAdminModerationSection(container, { isOfflineFallback: !isDeviceOnline() });
        const input = document.getElementById('mod-admin-search-input');
        if (input instanceof HTMLInputElement) {
            input.focus();
            const len = input.value.length;
            input.setSelectionRange(len, len);
        }
    }
};

window.saveModerationReportNote = async function(reportId) {
    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(tMod('modOfflineActionError', 'Du bist offline. Änderungen am Moderations-Log sind nur online möglich.'));
        return;
    }

    const report = cachedReports.find((r) => r.id === reportId);
    if (!report) return;

    const noteInput = document.getElementById(`mod-admin-note-${reportId}`);
    const adminNote = (noteInput?.value || '').trim();
    const nowIso = new Date().toISOString();

    try {
        const { error } = await _supabase
            .from('moderation_reports')
            .update({
                admin_note: adminNote || null,
                reviewed_by: state.currentUserEmail,
                reviewed_at: nowIso,
                updated_at: nowIso
            })
            .eq('id', reportId);

        if (error) throw error;

        await _supabase.from('moderation_logs').insert([{
            id: crypto.randomUUID(),
            report_id: reportId,
            target_type: report.target_type,
            target_id: report.target_id,
            target_author_email: report.reported_author_email,
            action: 'note_updated',
            previous_status: report.status,
            new_status: report.status,
            actor_email: state.currentUserEmail,
            note: adminNote || 'Vermerk geleert',
            content_snapshot: report.content_snapshot || null,
            created_at: nowIso
        }]);

        await loadModerationLogAdminPanel();
    } catch (err) {
        console.error('Fehler beim Speichern des Moderations-Vermerks:', err);
        alert('Vermerk konnte nicht gespeichert werden: ' + (err.message || 'Unbekannter Fehler'));
    }
};

window.updateModerationReportStatus = async function(reportId, nextStatus, actionName = 'status_changed') {
    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(tMod('modOfflineActionError', 'Du bist offline. Änderungen am Moderations-Log sind nur online möglich.'));
        return;
    }

    const report = cachedReports.find((r) => r.id === reportId);
    if (!report) return;

    const noteInput = document.getElementById(`mod-admin-note-${reportId}`);
    const adminNote = (noteInput?.value || report.admin_note || '').trim();
    const nowIso = new Date().toISOString();

    try {
        const { error } = await _supabase
            .from('moderation_reports')
            .update({
                status: nextStatus,
                resolution_action: actionName,
                admin_note: adminNote || null,
                reviewed_by: state.currentUserEmail,
                reviewed_at: nowIso,
                updated_at: nowIso
            })
            .eq('id', reportId);

        if (error) throw error;

        await _supabase.from('moderation_logs').insert([{
            id: crypto.randomUUID(),
            report_id: reportId,
            target_type: report.target_type,
            target_id: report.target_id,
            target_author_email: report.reported_author_email,
            action: actionName,
            previous_status: report.status,
            new_status: nextStatus,
            actor_email: state.currentUserEmail,
            note: adminNote || getActionLabel(actionName),
            content_snapshot: report.content_snapshot || null,
            created_at: nowIso
        }]);

        await loadModerationLogAdminPanel();
    } catch (err) {
        console.error('Fehler beim Status-Update im Moderations-Log:', err);
        alert('Status konnte nicht aktualisiert werden: ' + (err.message || 'Unbekannter Fehler'));
    }
};

window.deleteReportedContentAndResolve = async function(reportId) {
    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(tMod('modOfflineActionError', 'Du bist offline. Inhalte können nur online gelöscht werden.'));
        return;
    }

    const report = cachedReports.find((r) => r.id === reportId);
    if (!report) return;

    const confirmText = report.target_type === 'comment'
        ? tMod('modConfirmDeleteComment', 'Möchtest du diesen gemeldeten Kommentar wirklich dauerhaft entfernen und den Fall als erledigt protokollieren?')
        : tMod('modConfirmDeletePost', 'Möchtest du diesen gemeldeten Beitrag (inkl. Kommentaren) wirklich dauerhaft entfernen und den Fall als erledigt protokollieren?');

    if (!confirm(confirmText)) return;

    const noteInput = document.getElementById(`mod-admin-note-${reportId}`);
    const adminNote = (noteInput?.value || report.admin_note || '').trim();
    const nowIso = new Date().toISOString();

    try {
        if (report.target_type === 'comment') {
            const { error: delCommentErr } = await _supabase
                .from('comments')
                .delete()
                .eq('id', report.target_id);
            if (delCommentErr) throw delCommentErr;
        } else {
            // Erst zugehörige Kommentare entfernen, dann den Beitrag selbst
            await _supabase.from('comments').delete().eq('post_id', report.target_id);
            const { error: delPostErr } = await _supabase
                .from('media_posts')
                .delete()
                .eq('id', report.target_id);
            if (delPostErr) throw delPostErr;
        }

        const { error: updErr } = await _supabase
            .from('moderation_reports')
            .update({
                status: 'resolved',
                resolution_action: 'content_deleted',
                admin_note: adminNote || 'Inhalt durch Moderation entfernt',
                reviewed_by: state.currentUserEmail,
                reviewed_at: nowIso,
                updated_at: nowIso
            })
            .eq('id', reportId);

        if (updErr) throw updErr;

        await _supabase.from('moderation_logs').insert([{
            id: crypto.randomUUID(),
            report_id: reportId,
            target_type: report.target_type,
            target_id: report.target_id,
            target_author_email: report.reported_author_email,
            action: 'content_deleted',
            previous_status: report.status,
            new_status: 'resolved',
            actor_email: state.currentUserEmail,
            note: adminNote || 'Gemeldeter Inhalt dauerhaft entfernt',
            content_snapshot: report.content_snapshot || null,
            created_at: nowIso
        }]);

        if (typeof window.loadCampusFeed === 'function') {
            window.loadCampusFeed(state.currentReelFilter || 'foryou');
        }
        if (typeof window.loadMyProfilePosts === 'function') {
            window.loadMyProfilePosts();
        }

        await loadModerationLogAdminPanel();
        alert(tMod('modContentDeletedSuccess', 'Der gemeldete Inhalt wurde entfernt und im Moderations-Log protokolliert. ✅'));
    } catch (err) {
        console.error('Fehler beim Löschen des gemeldeten Inhalts:', err);
        alert('Inhalt konnte nicht gelöscht werden: ' + (err.message || 'Prüfe ggf. die Supabase DELETE-Policy.'));
    }
};

// Globale Exports für HTML-Handler & andere Module
window.openContentReportModal = openContentReportModal;
window.closeContentReportModal = closeContentReportModal;
window.submitContentReport = submitContentReport;
window.loadModerationLogAdminPanel = loadModerationLogAdminPanel;