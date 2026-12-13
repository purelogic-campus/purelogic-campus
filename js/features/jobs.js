// js/features/jobs.js - Job- und Praktikumsbörse für Studierende (Punkt 39)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError, safeAsyncAction } from '../network.js';
import { prefetchStaffBadges, renderStaffBadgeHtml } from './staff-verification.js';

const JOBS_CACHE_KEY = 'pure_logic_jobs_cache_v1';
const JOB_BOOKMARKS_CACHE_PREFIX = 'pure_logic_job_bookmarks_v1_';

let cachedJobsList = [];
let bookmarkedJobIds = new Set();
let activeViewScope = 'all'; // 'all' | 'saved' | 'mine'
let activeJobTypeFilter = 'all';
let activeWorkModeFilter = 'all';
let activeUniFilter = 'all';
let activeSearchQuery = '';
let previousFocusJobs = null;
let jobsListenersBound = false;

function isDeviceOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function t(key, fallback) {
    try {
        const lang = (
            localStorage.getItem('pure_logic_lang') ||
            localStorage.getItem('lang') ||
            'de'
        ).toLowerCase();
        const dict = window.translations?.[lang] || window.translations?.de;
        if (dict && typeof dict[key] === 'string' && dict[key].trim()) {
            return dict[key];
        }
    } catch (_e) {}
    return fallback;
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isCurrentUserAdmin() {
    const email = (state.currentUserEmail || '').trim().toLowerCase();
    return email === 'office@pure-logic.at' || email.includes('admin');
}

function normalizeSafeHttpUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return '';
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const parsed = new URL(candidate);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return parsed.toString();
        }
    } catch (_e) {}
    return '';
}

function getJobTypeMeta(type) {
    switch (type) {
        case 'internship':
            return { icon: '🚀', label: t('jobsTypeInternship', 'Praktikum'), cls: 'is-internship' };
        case 'working_student':
            return { icon: '💻', label: t('jobsTypeWorkingStudent', 'Werkstudent:in'), cls: 'is-working' };
        case 'research':
            return { icon: '🔬', label: t('jobsTypeResearch', 'Forschung / HiWi'), cls: 'is-research' };
        case 'tutoring':
            return { icon: '🎓', label: t('jobsTypeTutoring', 'Tutorium / Lehre'), cls: 'is-tutoring' };
        case 'part_time':
            return { icon: '⏱️', label: t('jobsTypePartTime', 'Teilzeit / Nebenjob'), cls: 'is-parttime' };
        case 'full_time':
            return { icon: '🏢', label: t('jobsTypeFullTime', 'Berufseinstieg'), cls: 'is-fulltime' };
        default:
            return { icon: '💼', label: type || 'Job', cls: '' };
    }
}

function getWorkModeMeta(mode) {
    switch (mode) {
        case 'remote':
            return { icon: '🌍', label: t('jobsWorkRemote', 'Remote') };
        case 'onsite':
            return { icon: '📍', label: t('jobsWorkOnsite', 'Vor Ort') };
        case 'hybrid':
        default:
            return { icon: '🔀', label: t('jobsWorkHybrid', 'Hybrid') };
    }
}

function readCachedJobs() {
    try {
        const raw = localStorage.getItem(JOBS_CACHE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
        return [];
    }
}

function writeCachedJobs(list) {
    try {
        if (!Array.isArray(list)) return;
        localStorage.setItem(JOBS_CACHE_KEY, JSON.stringify(list.slice(0, 80)));
    } catch (_e) {}
}

function getBookmarkCacheKey() {
    const email = (state.currentUserEmail || 'guest').trim().toLowerCase();
    return `${JOB_BOOKMARKS_CACHE_PREFIX}${email}`;
}

function readCachedBookmarks() {
    try {
        const raw = localStorage.getItem(getBookmarkCacheKey());
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(parsed) ? parsed : []);
    } catch (_e) {
        return new Set();
    }
}

function writeCachedBookmarks(idSet) {
    try {
        localStorage.setItem(getBookmarkCacheKey(), JSON.stringify(Array.from(idSet)));
    } catch (_e) {}
}

function ensureCampusJobsModal() {
    let modal = document.getElementById('campus-jobs-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'campus-jobs-modal';
    modal.className = 'hidden jobs-modal-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'campus-jobs-modal-title');

    modal.innerHTML = `
        <div class="container-box jobs-modal-shell">
            <div class="jobs-modal-header">
                <div>
                    <h3 id="campus-jobs-modal-title" class="jobs-modal-title">💼 ${escapeHtml(t('jobsModalTitle', 'Job- & Praktikumsbörse'))}</h3>
                    <p class="jobs-modal-subtitle">${escapeHtml(t('jobsModalSubtitle', 'Praktika, Werkstudentenjobs, HiWi-Stellen & Campus-Tutorien in Österreich'))}</p>
                </div>
                <div class="jobs-header-actions">
                    <button type="button" id="jobs-toggle-create-btn" class="btn btn-sm jobs-create-toggle-btn">+ ${escapeHtml(t('jobsPostNewBtn', 'Inserieren'))}</button>
                    <button type="button" id="jobs-close-btn" class="jobs-close-btn" aria-label="${escapeHtml(t('closeBtn', 'Schließen'))}">✕</button>
                </div>
            </div>

            <div id="jobs-create-form-panel" class="hidden jobs-create-panel">
                <h4 class="jobs-form-heading">✍️ ${escapeHtml(t('jobsFormTitle', 'Neues Job- oder Praktikumsangebot veröffentlichen'))}</h4>

                <div class="jobs-form-grid-2">
                    <div>
                        <label for="job-title-input" class="campus-field-label">${escapeHtml(t('jobsFieldTitle', 'Titel / Position *'))}</label>
                        <input type="text" id="job-title-input" placeholder="${escapeHtml(t('jobsFieldTitlePlaceholder', 'z. B. Werkstudent:in Web-Entwicklung'))}">
                    </div>
                    <div>
                        <label for="job-company-input" class="campus-field-label">${escapeHtml(t('jobsFieldCompany', 'Unternehmen / Institut *'))}</label>
                        <input type="text" id="job-company-input" placeholder="${escapeHtml(t('jobsFieldCompanyPlaceholder', 'z. B. TU Wien / Tech Startup'))}">
                    </div>
                </div>

                <div class="jobs-form-grid-3">
                    <div>
                        <label for="job-type-select" class="campus-field-label">${escapeHtml(t('jobsFieldType', 'Anstellungsart *'))}</label>
                        <select id="job-type-select">
                            <option value="internship">🚀 ${escapeHtml(t('jobsTypeInternship', 'Praktikum'))}</option>
                            <option value="working_student">💻 ${escapeHtml(t('jobsTypeWorkingStudent', 'Werkstudent:in'))}</option>
                            <option value="research">🔬 ${escapeHtml(t('jobsTypeResearch', 'Forschung / HiWi'))}</option>
                            <option value="tutoring">🎓 ${escapeHtml(t('jobsTypeTutoring', 'Tutorium / Lehre'))}</option>
                            <option value="part_time">⏱️ ${escapeHtml(t('jobsTypePartTime', 'Teilzeit / Nebenjob'))}</option>
                            <option value="full_time">🏢 ${escapeHtml(t('jobsTypeFullTime', 'Berufseinstieg'))}</option>
                        </select>
                    </div>
                    <div>
                        <label for="job-category-select" class="campus-field-label">${escapeHtml(t('jobsFieldCategory', 'Fachbereich'))}</label>
                        <select id="job-category-select">
                            <option value="IT & Tech">IT &amp; Tech</option>
                            <option value="Wirtschaft & Recht">Wirtschaft &amp; Recht</option>
                            <option value="Ingenieurwesen">Ingenieurwesen</option>
                            <option value="Medizin & Life Sciences">Medizin &amp; Life Sciences</option>
                            <option value="Lehre & Tutorium">Lehre &amp; Tutorium</option>
                            <option value="Design & Medien">Design &amp; Medien</option>
                            <option value="Gastro & Events">Gastro &amp; Events</option>
                            <option value="Sonstiges">Sonstiges</option>
                        </select>
                    </div>
                    <div>
                        <label for="job-work-mode-select" class="campus-field-label">${escapeHtml(t('jobsFieldWorkMode', 'Arbeitsmodell'))}</label>
                        <select id="job-work-mode-select">
                            <option value="hybrid">🔀 ${escapeHtml(t('jobsWorkHybrid', 'Hybrid'))}</option>
                            <option value="onsite">📍 ${escapeHtml(t('jobsWorkOnsite', 'Vor Ort'))}</option>
                            <option value="remote">🌍 ${escapeHtml(t('jobsWorkRemote', 'Remote'))}</option>
                        </select>
                    </div>
                </div>

                <div class="jobs-form-grid-2">
                    <div>
                        <label for="job-location-input" class="campus-field-label">${escapeHtml(t('jobsFieldLocation', 'Standort *'))}</label>
                        <input type="text" id="job-location-input" placeholder="${escapeHtml(t('jobsFieldLocationPlaceholder', 'z. B. 1040 Wien'))}">
                    </div>
                    <div>
                        <label for="job-uni-focus-select" class="campus-field-label">${escapeHtml(t('jobsFieldUni', 'Ziel-Hochschule'))}</label>
                        <select id="job-uni-focus-select">
                            <option value="Alle Wiener Unis">Alle Wiener Unis</option>
                            <option value="Universität Wien">Universität Wien</option>
                            <option value="TU Wien">TU Wien</option>
                            <option value="Wirtschaftsuniversität Wien (WU)">WU Wien</option>
                            <option value="MedUni Wien">MedUni Wien</option>
                            <option value="BOKU Wien">BOKU Wien</option>
                            <option value="FH Wien">FH Wien</option>
                        </select>
                    </div>
                </div>

                <div class="jobs-form-grid-2">
                    <div>
                        <label for="job-compensation-input" class="campus-field-label">${escapeHtml(t('jobsFieldCompensation', 'Vergütung / Gehalt'))}</label>
                        <input type="text" id="job-compensation-input" placeholder="${escapeHtml(t('jobsFieldCompPlaceholder', 'z. B. € 18/Std. oder KV + Überzahlung'))}">
                    </div>
                    <div>
                        <label for="job-hours-input" class="campus-field-label">${escapeHtml(t('jobsFieldHours', 'Wochenstunden'))}</label>
                        <input type="text" id="job-hours-input" placeholder="${escapeHtml(t('jobsFieldHoursPlaceholder', 'z. B. 15–20 h/Woche'))}">
                    </div>
                </div>

                <label for="job-description-input" class="campus-field-label">${escapeHtml(t('jobsFieldDescription', 'Aufgaben & Beschreibung *'))}</label>
                <textarea id="job-description-input" rows="3" placeholder="${escapeHtml(t('jobsFieldDescPlaceholder', 'Worum geht es? Was erwartet die Studierenden?'))}"></textarea>

                <label for="job-requirements-input" class="campus-field-label">${escapeHtml(t('jobsFieldRequirements', 'Anforderungen / Skills (optional)'))}</label>
                <input type="text" id="job-requirements-input" placeholder="${escapeHtml(t('jobsFieldReqPlaceholder', 'z. B. ab 3. Semester, Python, Teamfähigkeit'))}">

                <div class="jobs-form-grid-2">
                    <div>
                        <label for="job-url-input" class="campus-field-label">${escapeHtml(t('jobsFieldUrl', 'Bewerbungs-Link (optional)'))}</label>
                        <input type="text" id="job-url-input" placeholder="https://karriere.beispiel.at/job">
                    </div>
                    <div>
                        <label for="job-contact-email-input" class="campus-field-label">${escapeHtml(t('jobsFieldContactEmail', 'Bewerbungs-E-Mail (optional)'))}</label>
                        <input type="email" id="job-contact-email-input" placeholder="jobs@beispiel.at">
                    </div>
                </div>

                <div class="jobs-form-actions">
                    <button type="button" id="jobs-submit-btn" class="btn jobs-submit-btn">${escapeHtml(t('jobsPublishBtn', 'Angebot veröffentlichen 🚀'))}</button>
                    <button type="button" id="jobs-cancel-create-btn" class="btn btn-secondary btn-sm">${escapeHtml(t('cancelBtn', 'Abbrechen'))}</button>
                </div>
            </div>

            <div class="jobs-filters-bar">
                <div class="jobs-scope-tabs" role="tablist" aria-label="${escapeHtml(t('jobsScopeLabel', 'Ansicht wählen'))}">
                    <button type="button" role="tab" aria-selected="true" class="jobs-scope-btn active" data-jobs-scope="all">💼 ${escapeHtml(t('jobsScopeAll', 'Alle Angebote'))}</button>
                    <button type="button" role="tab" aria-selected="false" class="jobs-scope-btn" data-jobs-scope="saved">⭐ ${escapeHtml(t('jobsScopeSaved', 'Gemerkt'))}</button>
                    <button type="button" role="tab" aria-selected="false" class="jobs-scope-btn" data-jobs-scope="mine">📝 ${escapeHtml(t('jobsScopeMine', 'Meine Inserate'))}</button>
                </div>

                <div class="jobs-search-row">
                    <input type="search" id="jobs-search-input" aria-label="${escapeHtml(t('jobsSearchPlaceholder', 'Nach Job, Firma, Skill oder Ort suchen...'))}" placeholder="🔍 ${escapeHtml(t('jobsSearchPlaceholder', 'Nach Job, Firma, Skill oder Ort suchen...'))}">
                    <select id="jobs-filter-workmode" aria-label="${escapeHtml(t('jobsFieldWorkMode', 'Arbeitsmodell'))}">
                        <option value="all">${escapeHtml(t('jobsAllModes', 'Alle Modelle'))}</option>
                        <option value="onsite">📍 ${escapeHtml(t('jobsWorkOnsite', 'Vor Ort'))}</option>
                        <option value="hybrid">🔀 ${escapeHtml(t('jobsWorkHybrid', 'Hybrid'))}</option>
                        <option value="remote">🌍 ${escapeHtml(t('jobsWorkRemote', 'Remote'))}</option>
                    </select>
                    <select id="jobs-filter-uni" aria-label="${escapeHtml(t('jobsFieldUni', 'Ziel-Hochschule'))}">
                        <option value="all">${escapeHtml(t('jobsAllUnis', 'Alle Hochschulen'))}</option>
                        <option value="Universität Wien">Universität Wien</option>
                        <option value="TU Wien">TU Wien</option>
                        <option value="Wirtschaftsuniversität Wien (WU)">WU Wien</option>
                        <option value="MedUni Wien">MedUni Wien</option>
                        <option value="BOKU Wien">BOKU Wien</option>
                        <option value="FH Wien">FH Wien</option>
                    </select>
                </div>

                <div class="category-group jobs-type-pills" id="jobs-type-pills">
                    <button type="button" class="cat-pill active" data-job-type="all">${escapeHtml(t('filterAll', 'Alle'))}</button>
                    <button type="button" class="cat-pill" data-job-type="internship">🚀 ${escapeHtml(t('jobsTypeInternship', 'Praktikum'))}</button>
                    <button type="button" class="cat-pill" data-job-type="working_student">💻 ${escapeHtml(t('jobsTypeWorkingStudent', 'Werkstudent:in'))}</button>
                    <button type="button" class="cat-pill" data-job-type="research">🔬 ${escapeHtml(t('jobsTypeResearch', 'Forschung / HiWi'))}</button>
                    <button type="button" class="cat-pill" data-job-type="tutoring">🎓 ${escapeHtml(t('jobsTypeTutoring', 'Tutorium'))}</button>
                    <button type="button" class="cat-pill" data-job-type="part_time">⏱️ ${escapeHtml(t('jobsTypePartTime', 'Teilzeit'))}</button>
                    <button type="button" class="cat-pill" data-job-type="full_time">🏢 ${escapeHtml(t('jobsTypeFullTime', 'Berufseinstieg'))}</button>
                </div>
            </div>

            <div id="jobs-list-container" class="jobs-list-container" aria-live="polite">
                <p class="jobs-empty-state">${escapeHtml(t('jobsLoading', 'Lade Stellenangebote...'))}</p>
            </div>
        </div>
    `;

    document.body.appendChild(modal);
    bindCampusJobsModalEvents(modal);
    return modal;
}

function bindCampusJobsModalEvents(modal) {
    if (jobsListenersBound) return;
    jobsListenersBound = true;

    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            closeCampusJobsModal();
        }
    });

    modal.querySelector('#jobs-close-btn')?.addEventListener('click', () => {
        closeCampusJobsModal();
    });

    modal.querySelector('#jobs-toggle-create-btn')?.addEventListener('click', () => {
        const panel = modal.querySelector('#jobs-create-form-panel');
        if (!panel) return;
        const willShow = panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !willShow);
        if (willShow) {
            modal.querySelector('#job-title-input')?.focus();
        }
    });

    modal.querySelector('#jobs-cancel-create-btn')?.addEventListener('click', () => {
        modal.querySelector('#jobs-create-form-panel')?.classList.add('hidden');
    });

    modal.querySelector('#jobs-submit-btn')?.addEventListener('click', () => {
        submitCampusJob();
    });

    modal.querySelectorAll('[data-jobs-scope]').forEach((btn) => {
        btn.addEventListener('click', () => {
            activeViewScope = btn.getAttribute('data-jobs-scope') || 'all';
            modal.querySelectorAll('[data-jobs-scope]').forEach((b) => {
                const isActive = b.getAttribute('data-jobs-scope') === activeViewScope;
                b.classList.toggle('active', isActive);
                b.setAttribute('aria-selected', String(isActive));
            });
            renderCampusJobsList(false);
        });
    });

    modal.querySelectorAll('[data-job-type]').forEach((pill) => {
        pill.addEventListener('click', () => {
            activeJobTypeFilter = pill.getAttribute('data-job-type') || 'all';
            modal.querySelectorAll('[data-job-type]').forEach((p) => {
                p.classList.toggle('active', p.getAttribute('data-job-type') === activeJobTypeFilter);
            });
            renderCampusJobsList(false);
        });
    });

    modal.querySelector('#jobs-search-input')?.addEventListener('input', (e) => {
        activeSearchQuery = String(e.target?.value || '').trim().toLowerCase();
        renderCampusJobsList(false);
    });

    modal.querySelector('#jobs-filter-workmode')?.addEventListener('change', (e) => {
        activeWorkModeFilter = e.target?.value || 'all';
        renderCampusJobsList(false);
    });

    modal.querySelector('#jobs-filter-uni')?.addEventListener('change', (e) => {
        activeUniFilter = e.target?.value || 'all';
        renderCampusJobsList(false);
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const m = document.getElementById('campus-jobs-modal');
        if (m && !m.classList.contains('hidden')) {
            closeCampusJobsModal();
        }
    });
}

export async function openCampusJobsModal() {
    previousFocusJobs = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = ensureCampusJobsModal();
    modal.classList.remove('hidden');

    const searchInput = document.getElementById('jobs-search-input');
    if (searchInput instanceof HTMLElement) {
        requestAnimationFrame(() => searchInput.focus());
    }

    await loadCampusJobs(true);
}

export function closeCampusJobsModal() {
    const modal = document.getElementById('campus-jobs-modal');
    if (modal) modal.classList.add('hidden');
    if (previousFocusJobs && previousFocusJobs.isConnected) {
        previousFocusJobs.focus();
    }
    previousFocusJobs = null;
}

export async function loadCampusJobs(forceRefresh = false) {
    const container = document.getElementById('jobs-list-container');
    if (!container) return;

    bookmarkedJobIds = readCachedBookmarks();

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        cachedJobsList = readCachedJobs();
        renderCampusJobsList(true);
        return;
    }

    if (forceRefresh || cachedJobsList.length === 0) {
        container.innerHTML = `<p class="jobs-empty-state">${escapeHtml(t('jobsLoading', 'Lade Stellenangebote...'))}</p>`;
    }

    try {
        const { data: jobs, error } = await _supabase
            .from('campus_jobs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);

        if (error) throw error;

        renderOfflineBanner(false);
        cachedJobsList = Array.isArray(jobs) ? jobs : [];
        writeCachedJobs(cachedJobsList);

        if (state.currentUserEmail) {
            const { data: bookmarks } = await safeAsyncAction(
                () => _supabase
                    .from('campus_job_bookmarks')
                    .select('job_id')
                    .eq('user_email', state.currentUserEmail),
                { silent: true }
            );
            if (Array.isArray(bookmarks)) {
                bookmarkedJobIds = new Set(bookmarks.map((b) => b.job_id));
                writeCachedBookmarks(bookmarkedJobIds);
            }
        }

        const authors = cachedJobsList.map((j) => j.author_email).filter(Boolean);
        await prefetchStaffBadges(authors);

        renderCampusJobsList(false);
    } catch (err) {
        console.error('Fehler beim Laden der Job- & Praktikumsbörse:', err);
        const offline = isNetworkError(err);
        if (offline) {
            renderOfflineBanner(true);
            const cached = readCachedJobs();
            if (cached.length > 0) {
                cachedJobsList = cached;
                renderCampusJobsList(true);
                return;
            }
        }
        container.innerHTML = `
            <div class="jobs-error-box">
                <div>${offline ? escapeHtml(t('jobsOfflineLoadError', '📡 Offline – Stellenangebote konnten nicht geladen werden.')) : escapeHtml(t('jobsLoadError', 'Fehler beim Laden der Stellenangebote.'))}</div>
                <button type="button" onclick="window.loadCampusJobs(true)" class="btn btn-secondary btn-sm">${escapeHtml(t('jobsRetryBtn', 'Erneut versuchen 🔄'))}</button>
            </div>
        `;
    }
}

function getFilteredJobs() {
    const myEmail = (state.currentUserEmail || '').trim().toLowerCase();

    return cachedJobsList.filter((job) => {
        const isMine = myEmail && String(job.author_email || '').trim().toLowerCase() === myEmail;

        if (activeViewScope === 'mine') {
            if (!isMine) return false;
        } else if (activeViewScope === 'saved') {
            if (!bookmarkedJobIds.has(job.id)) return false;
        } else {
            if (job.is_active === false && !isMine && !isCurrentUserAdmin()) return false;
        }

        if (activeJobTypeFilter !== 'all' && job.job_type !== activeJobTypeFilter) {
            return false;
        }

        if (activeWorkModeFilter !== 'all' && job.work_mode !== activeWorkModeFilter) {
            return false;
        }

        if (
            activeUniFilter !== 'all' &&
            job.university_focus !== activeUniFilter &&
            job.university_focus !== 'Alle Wiener Unis'
        ) {
            return false;
        }

        if (activeSearchQuery) {
            const haystack = [
                job.title,
                job.company,
                job.category,
                job.location,
                job.university_focus,
                job.compensation,
                job.description,
                job.requirements
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();

            if (!haystack.includes(activeSearchQuery)) return false;
        }

        return true;
    });
}

function renderCampusJobsList(isOfflineFallback = false) {
    const container = document.getElementById('jobs-list-container');
    if (!container) return;

    const filtered = getFilteredJobs();
    container.innerHTML = '';

    if (isOfflineFallback) {
        const offlineNotice = document.createElement('div');
        offlineNotice.className = 'offline-fallback-box';
        offlineNotice.style.margin = '0 0 8px 0';
        offlineNotice.innerHTML = `
            <div class="offline-fallback-title">📡 ${escapeHtml(t('jobsOfflineCacheTitle', 'Offline-Modus (zwischengespeicherte Stellen)'))}</div>
            <div class="offline-fallback-desc">${escapeHtml(t('jobsOfflineCacheDesc', 'Neue Angebote können wieder veröffentlicht werden, sobald eine Internetverbindung besteht.'))}</div>
            <button type="button" onclick="window.loadCampusJobs(true)" class="btn btn-secondary btn-sm">${escapeHtml(t('jobsReconnectBtn', 'Neu verbinden 🔄'))}</button>
        `;
        container.appendChild(offlineNotice);
    }

    if (filtered.length === 0) {
        const emptyEl = document.createElement('p');
        emptyEl.className = 'jobs-empty-state';
        emptyEl.textContent =
            activeViewScope === 'saved'
                ? t('jobsEmptySaved', 'Noch keine Stellenangebote auf deiner Merkliste gespeichert.')
                : activeViewScope === 'mine'
                    ? t('jobsEmptyMine', 'Du hast noch keine Stellen- oder Praktikumsangebote erstellt.')
                    : t('jobsEmptyAll', 'Keine passenden Jobs oder Praktika gefunden. Passe die Filter an oder inseriere selbst!');
        container.appendChild(emptyEl);
        return;
    }

    const myEmail = (state.currentUserEmail || '').trim().toLowerCase();
    const isAdmin = isCurrentUserAdmin();

    filtered.forEach((job) => {
        const typeMeta = getJobTypeMeta(job.job_type);
        const modeMeta = getWorkModeMeta(job.work_mode);
        const authorEmail = String(job.author_email || '');
        const isMine = myEmail && authorEmail.toLowerCase() === myEmail;
        const canManage = isMine || isAdmin;
        const isSaved = bookmarkedJobIds.has(job.id);
        const safeUrl = normalizeSafeHttpUrl(job.application_url);
        const contactMail = String(job.contact_email || '').trim();
        const staffBadgeHtml = renderStaffBadgeHtml(authorEmail, { compact: true, clickable: true });
        const dateStr = job.created_at ? new Date(job.created_at).toLocaleDateString() : '';

        const card = document.createElement('article');
        card.className = `jobs-card ${job.is_active === false ? 'is-inactive' : ''}`;

        card.innerHTML = `
            <div class="jobs-card-top">
                <div class="jobs-card-badges">
                    <span class="jobs-type-badge ${typeMeta.cls}">${typeMeta.icon} ${escapeHtml(typeMeta.label)}</span>
                    <span class="campus-badge">${modeMeta.icon} ${escapeHtml(modeMeta.label)}</span>
                    <span class="campus-badge">📂 ${escapeHtml(job.category || 'Campus')}</span>
                    ${job.is_active === false ? `<span class="campus-badge danger">⏸️ ${escapeHtml(t('jobsStatusPaused', 'Besetzt / Pausiert'))}</span>` : ''}
                </div>
                <button type="button" class="jobs-bookmark-btn ${isSaved ? 'is-saved' : ''}" data-bookmark-job-id="${escapeHtml(job.id)}" aria-pressed="${isSaved}" aria-label="${escapeHtml(isSaved ? t('jobsRemoveBookmark', 'Von Merkliste entfernen') : t('jobsAddBookmark', 'Auf Merkliste speichern'))}" title="${escapeHtml(isSaved ? t('jobsRemoveBookmark', 'Von Merkliste entfernen') : t('jobsAddBookmark', 'Merken'))}">
                    ${isSaved ? '⭐' : '☆'}
                </button>
            </div>

            <h4 class="jobs-card-title">${escapeHtml(job.title)}</h4>
            <div class="jobs-card-company">🏢 ${escapeHtml(job.company)} • 📍 ${escapeHtml(job.location)}</div>

            <div class="jobs-card-meta-row">
                <span>🎓 ${escapeHtml(job.university_focus || 'Alle Wiener Unis')}</span>
                ${job.hours_per_week ? `<span>⏱️ ${escapeHtml(job.hours_per_week)}</span>` : ''}
                ${job.compensation ? `<span class="jobs-comp-pill">💶 ${escapeHtml(job.compensation)}</span>` : ''}
                ${dateStr ? `<span>📅 ${escapeHtml(dateStr)}</span>` : ''}
            </div>

            <p class="jobs-card-desc">${escapeHtml(job.description)}</p>
            ${job.requirements ? `<div class="jobs-card-req"><strong>${escapeHtml(t('jobsReqLabel', 'Anforderungen:'))}</strong> ${escapeHtml(job.requirements)}</div>` : ''}

            <div class="jobs-card-footer">
                <div class="jobs-card-author">
                    <button type="button" class="jobs-author-btn" data-open-author="${escapeHtml(authorEmail)}">
                        👤 ${escapeHtml(authorEmail.split('@')[0] || 'Campus')}
                    </button>
                    ${staffBadgeHtml}
                </div>

                <div class="jobs-card-cta-group">
                    ${safeUrl ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm jobs-apply-link-btn">🔗 ${escapeHtml(t('jobsApplyLinkBtn', 'Bewerben'))}</a>` : ''}
                    ${contactMail ? `<a href="mailto:${encodeURIComponent(contactMail)}?subject=${encodeURIComponent('Bewerbung: ' + (job.title || ''))}" class="btn btn-secondary btn-sm">✉️ ${escapeHtml(t('jobsApplyMailBtn', 'E-Mail'))}</a>` : ''}
                    ${state.currentUserEmail && !isMine ? `<button type="button" class="btn btn-secondary btn-sm" data-dm-author="${escapeHtml(authorEmail)}">💬 DM</button>` : ''}
                </div>
            </div>

            ${canManage ? `
                <div class="jobs-owner-bar">
                    <button type="button" class="btn btn-secondary btn-sm" data-toggle-active="${escapeHtml(job.id)}" data-next-active="${job.is_active === false ? 'true' : 'false'}">
                        ${job.is_active === false ? `▶️ ${escapeHtml(t('jobsReactivateBtn', 'Wieder aktivieren'))}` : `⏸️ ${escapeHtml(t('jobsMarkFilledBtn', 'Als besetzt markieren'))}`}
                    </button>
                    <button type="button" class="btn btn-sm danger" data-delete-job="${escapeHtml(job.id)}">🗑️ ${escapeHtml(t('jobsDeleteBtn', 'Löschen'))}</button>
                </div>
            ` : ''}
        `;

        card.querySelector('[data-bookmark-job-id]')?.addEventListener('click', () => {
            toggleJobBookmark(job.id);
        });

        card.querySelector('[data-open-author]')?.addEventListener('click', () => {
            if (typeof window.openPublicProfile === 'function' && authorEmail) {
                closeCampusJobsModal();
                window.openPublicProfile(authorEmail);
            }
        });

        card.querySelector('[data-dm-author]')?.addEventListener('click', () => {
            if (typeof window.openDirectMessageWith === 'function' && authorEmail) {
                closeCampusJobsModal();
                window.openDirectMessageWith(authorEmail);
            }
        });

        card.querySelector('[data-toggle-active]')?.addEventListener('click', (e) => {
            const btn = e.currentTarget;
            const nextActive = btn.getAttribute('data-next-active') === 'true';
            toggleJobActiveStatus(job.id, nextActive);
        });

        card.querySelector('[data-delete-job]')?.addEventListener('click', () => {
            deleteCampusJob(job.id);
        });

        container.appendChild(card);
    });
}

async function submitCampusJob() {
    if (!state.currentUserEmail) {
        alert(t('jobsLoginRequired', 'Bitte logge dich ein, um ein Job- oder Praktikumsangebot zu veröffentlichen.'));
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(t('jobsOfflinePublishError', 'Du bist aktuell offline. Angebote können nur mit Internetverbindung veröffentlicht werden.'));
        return;
    }

    const title = document.getElementById('job-title-input')?.value.trim() || '';
    const company = document.getElementById('job-company-input')?.value.trim() || '';
    const jobType = document.getElementById('job-type-select')?.value || 'internship';
    const category = document.getElementById('job-category-select')?.value || 'IT & Tech';
    const workMode = document.getElementById('job-work-mode-select')?.value || 'hybrid';
    const location = document.getElementById('job-location-input')?.value.trim() || '';
    const universityFocus = document.getElementById('job-uni-focus-select')?.value || 'Alle Wiener Unis';
    const compensation = document.getElementById('job-compensation-input')?.value.trim() || '';
    const hoursPerWeek = document.getElementById('job-hours-input')?.value.trim() || '';
    const description = document.getElementById('job-description-input')?.value.trim() || '';
    const requirements = document.getElementById('job-requirements-input')?.value.trim() || '';
    const rawUrl = document.getElementById('job-url-input')?.value.trim() || '';
    const contactEmail = document.getElementById('job-contact-email-input')?.value.trim() || '';

    if (!title || !company || !location || !description) {
        alert(t('jobsMissingFields', 'Bitte fülle alle Pflichtfelder (*) aus (Titel, Unternehmen, Standort und Beschreibung).'));
        return;
    }

    const combinedText = `${title} ${company} ${location} ${compensation} ${hoursPerWeek} ${description} ${requirements}`;
    if (!validateInputOrAlert(combinedText)) {
        return;
    }

    let safeUrl = '';
    if (rawUrl) {
        safeUrl = normalizeSafeHttpUrl(rawUrl);
        if (!safeUrl) {
            alert(t('jobsInvalidUrl', 'Bitte gib einen gültigen Bewerbungs-Link (http:// oder https://) ein.'));
            return;
        }
    }

    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
        alert(t('jobsInvalidEmail', 'Bitte gib eine gültige Bewerbungs-E-Mail-Adresse ein.'));
        return;
    }

    const submitBtn = document.getElementById('jobs-submit-btn');
    if (submitBtn) submitBtn.disabled = true;

    try {
        const payload = {
            id: crypto.randomUUID(),
            title,
            company,
            job_type: jobType,
            category,
            university_focus: universityFocus,
            location,
            work_mode: workMode,
            compensation: compensation || null,
            hours_per_week: hoursPerWeek || null,
            description,
            requirements: requirements || null,
            application_url: safeUrl || null,
            contact_email: contactEmail || null,
            author_email: state.currentUserEmail,
            is_active: true,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };

        const { error } = await _supabase.from('campus_jobs').insert([payload]);
        if (error) throw error;

        [
            'job-title-input',
            'job-company-input',
            'job-location-input',
            'job-compensation-input',
            'job-hours-input',
            'job-description-input',
            'job-requirements-input',
            'job-url-input',
            'job-contact-email-input'
        ].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        document.getElementById('jobs-create-form-panel')?.classList.add('hidden');
        alert(t('jobsPublishSuccess', 'Job- / Praktikumsangebot erfolgreich veröffentlicht! 💼'));
        await loadCampusJobs(true);
    } catch (err) {
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
            alert(t('jobsOfflinePublishError', 'Netzwerkverlust beim Veröffentlichen. Bitte prüfe deine Verbindung.'));
        } else {
            alert('Fehler beim Veröffentlichen: ' + (err.message || 'Unbekannter Fehler'));
        }
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

async function toggleJobBookmark(jobId) {
    if (!state.currentUserEmail) {
        alert(t('jobsBookmarkLoginRequired', 'Bitte logge dich ein, um Stellen auf deiner Merkliste zu speichern.'));
        return;
    }

    const willSave = !bookmarkedJobIds.has(jobId);
    if (willSave) {
        bookmarkedJobIds.add(jobId);
    } else {
        bookmarkedJobIds.delete(jobId);
    }
    writeCachedBookmarks(bookmarkedJobIds);
    renderCampusJobsList(!isDeviceOnline());

    if (!isDeviceOnline()) return;

    try {
        if (willSave) {
            await _supabase.from('campus_job_bookmarks').insert([{
                id: crypto.randomUUID(),
                job_id: jobId,
                user_email: state.currentUserEmail
            }]);
        } else {
            await _supabase
                .from('campus_job_bookmarks')
                .delete()
                .eq('job_id', jobId)
                .eq('user_email', state.currentUserEmail);
        }
    } catch (err) {
        console.warn('Bookmark-Sync Hinweis:', err);
    }
}

async function toggleJobActiveStatus(jobId, nextActive) {
    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(t('jobsOfflineActionError', 'Diese Aktion erfordert eine Internetverbindung.'));
        return;
    }

    const { error } = await safeAsyncAction(
        () => _supabase
            .from('campus_jobs')
            .update({ is_active: nextActive, updated_at: new Date().toISOString() })
            .eq('id', jobId),
        { errorPrefix: 'Status konnte nicht geändert werden' }
    );

    if (!error) {
        await loadCampusJobs(true);
    }
}

async function deleteCampusJob(jobId) {
    if (!confirm(t('jobsDeleteConfirm', 'Möchtest du dieses Stellenangebot wirklich löschen?'))) {
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(t('jobsOfflineActionError', 'Diese Aktion erfordert eine Internetverbindung.'));
        return;
    }

    const { error } = await safeAsyncAction(
        () => _supabase.from('campus_jobs').delete().eq('id', jobId),
        { errorPrefix: 'Stellenangebot konnte nicht gelöscht werden' }
    );

    if (!error) {
        bookmarkedJobIds.delete(jobId);
        writeCachedBookmarks(bookmarkedJobIds);
        await loadCampusJobs(true);
    }
}

window.openCampusJobsModal = openCampusJobsModal;
window.closeCampusJobsModal = closeCampusJobsModal;
window.loadCampusJobs = loadCampusJobs;