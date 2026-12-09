// js/features/staff-verification.js - Verifizierungs-Badge-System für offizielle Hochschul-Mitarbeiter (Punkt 35)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError, safeAsyncAction } from '../network.js';

const STAFF_CACHE_KEY = 'pure_logic_staff_badges_cache_v1';
const CACHE_TTL_MS = 5 * 60 * 1000;

const STAFF_ROLES = [
    'Professor:in',
    'Lehrbeauftragte:r / Dozent:in',
    'Studienservice / SSC',
    'Dekanat / Institutsleitung',
    'ÖH / Hochschulvertretung',
    'Bibliothek / IT / Verwaltung'
];

const VIENNA_INSTITUTIONS = [
    'Universität Wien',
    'TU Wien',
    'Wirtschaftsuniversität Wien (WU)',
    'MedUni Wien',
    'BOKU Wien',
    'FH Wien',
    'FH Technikum Wien',
    'Vetmeduni Vienna',
    'Akademie der bildenden Künste Wien',
    'Universität für angewandte Kunst Wien',
    'mdw – Universität für Musik und darstellende Kunst'
];

const staffBadgeMap = new Map();
let lastFocusedBeforeStaffModal = null;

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

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function tStaff(key, fallback) {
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

function isAdminEmail(email) {
    const norm = normalizeEmail(email);
    if (!norm) return false;
    return norm === 'office@pure-logic.at' || norm.includes('admin');
}

function isMissingSchemaError(error) {
    const msg = String(error?.message || error?.details || '').toLowerCase();
    return (
        error?.code === '42703' ||
        error?.code === '42P01' ||
        msg.includes('does not exist') ||
        msg.includes('could not find the')
    );
}

function loadCacheFromStorage() {
    try {
        const raw = localStorage.getItem(STAFF_CACHE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return;
        Object.entries(parsed).forEach(([emailKey, meta]) => {
            if (emailKey && meta && typeof meta === 'object') {
                staffBadgeMap.set(emailKey, meta);
            }
        });
    } catch (_e) {}
}

function persistCacheToStorage() {
    try {
        const obj = {};
        let count = 0;
        for (const [key, val] of staffBadgeMap.entries()) {
            obj[key] = val;
            count += 1;
            if (count >= 400) break;
        }
        localStorage.setItem(STAFF_CACHE_KEY, JSON.stringify(obj));
    } catch (_e) {}
}

loadCacheFromStorage();

export function cacheStaffMeta(email, userRow) {
    const key = normalizeEmail(email || userRow?.email);
    if (!key || !userRow) return null;

    const meta = {
        email: key,
        is_staff_verified: Boolean(userRow.is_staff_verified),
        staff_role: userRow.staff_role || '',
        staff_department: userRow.staff_department || '',
        staff_institution: userRow.staff_institution || userRow.university || '',
        staff_verified_at: userRow.staff_verified_at || null,
        cached_at: Date.now()
    };

    staffBadgeMap.set(key, meta);
    persistCacheToStorage();
    return meta;
}

export function getCachedStaffMeta(email) {
    const key = normalizeEmail(email);
    if (!key) return null;
    return staffBadgeMap.get(key) || null;
}

export async function prefetchStaffBadges(emails = []) {
    const unique = Array.from(
        new Set(
            (Array.isArray(emails) ? emails : [])
                .map(normalizeEmail)
                .filter(Boolean)
        )
    );

    const now = Date.now();
    const toFetch = unique.filter((email) => {
        const cached = staffBadgeMap.get(email);
        if (!cached) return true;
        return now - (cached.cached_at || 0) > CACHE_TTL_MS;
    });

    if (toFetch.length === 0 || !isDeviceOnline()) {
        return;
    }

    for (let i = 0; i < toFetch.length; i += 50) {
        const batch = toFetch.slice(i, i + 50);
        try {
            const { data, error } = await _supabase
                .from('users')
                .select('email, university, is_staff_verified, staff_role, staff_department, staff_institution, staff_verified_at')
                .in('email', batch);

            if (error) {
                if (!isMissingSchemaError(error) && isNetworkError(error)) {
                    renderOfflineBanner(true);
                }
                return;
            }

            const foundSet = new Set();
            (data || []).forEach((row) => {
                const key = normalizeEmail(row.email);
                foundSet.add(key);
                cacheStaffMeta(key, row);
            });

            batch.forEach((email) => {
                if (!foundSet.has(email) && !staffBadgeMap.has(email)) {
                    staffBadgeMap.set(email, {
                        email,
                        is_staff_verified: false,
                        staff_role: '',
                        staff_department: '',
                        staff_institution: '',
                        staff_verified_at: null,
                        cached_at: now
                    });
                }
            });
            persistCacheToStorage();
        } catch (err) {
            if (isNetworkError(err)) renderOfflineBanner(true);
            return;
        }
    }
}

export async function getStaffMetaForEmail(email, forceRefresh = false) {
    const key = normalizeEmail(email);
    if (!key) return null;

    const cached = staffBadgeMap.get(key);
    if (!forceRefresh && cached && Date.now() - (cached.cached_at || 0) < CACHE_TTL_MS) {
        return cached;
    }

    if (!isDeviceOnline()) {
        return cached || null;
    }

    try {
        const { data, error } = await _supabase
            .from('users')
            .select('email, university, is_staff_verified, staff_role, staff_department, staff_institution, staff_verified_at')
            .eq('email', key)
            .maybeSingle();

        if (error) {
            if (!isMissingSchemaError(error) && isNetworkError(error)) {
                renderOfflineBanner(true);
            }
            return cached || null;
        }

        if (data) {
            return cacheStaffMeta(key, data);
        }
        return cached || null;
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
        return cached || null;
    }
}

/**
 * Rendert das barrierefreie Verifizierungs-Badge für offizielle Hochschul-Mitarbeiter.
 * @param {string|object} source E-Mail-Adresse oder User-/Meta-Objekt
 * @param {{ compact?: boolean, showDetails?: boolean, clickable?: boolean, extraClass?: string }} options
 */
export function renderStaffBadgeHtml(source, options = {}) {
    const {
        compact = false,
        showDetails = false,
        clickable = true,
        extraClass = ''
    } = options;

    let meta = null;
    if (typeof source === 'string') {
        meta = getCachedStaffMeta(source);
    } else if (source && typeof source === 'object') {
        if (source.is_staff_verified) {
            meta = source;
        } else if (source.email) {
            meta = getCachedStaffMeta(source.email);
        }
    }

    if (!meta || !meta.is_staff_verified) {
        return '';
    }

    const roleText = meta.staff_role || tStaff('staffBadgeDefaultRole', 'Hochschul-Mitarbeiter:in');
    const instText = meta.staff_institution || meta.university || '';
    const deptText = meta.staff_department || '';
    const verifiedAt = meta.staff_verified_at || '';

    const shortLabel = tStaff('staffBadgeShort', 'Offiziell');
    const fullLabel = tStaff('staffBadgeFull', 'Offizielle:r Hochschul-Mitarbeiter:in');

    const tooltipParts = [fullLabel, roleText, instText, deptText].filter(Boolean);
    const ariaLabel = tooltipParts.join(' • ');

    let visibleText = compact ? `🏛️ ${escapeHtml(shortLabel)}` : `🏛️ ${escapeHtml(fullLabel)}`;
    if (showDetails) {
        const subParts = [roleText, instText].filter(Boolean).map(escapeHtml);
        if (subParts.length > 0) {
            visibleText = `🏛️ ${escapeHtml(shortLabel)} • ${subParts.join(' • ')}`;
        }
    } else if (!compact && instText) {
        visibleText = `🏛️ ${escapeHtml(shortLabel)} • ${escapeHtml(instText)}`;
    }

    const encodedMeta = escapeHtml(
        JSON.stringify({
            staff_role: roleText,
            staff_institution: instText,
            staff_department: deptText,
            staff_verified_at: verifiedAt
        })
    );

    const sizeClass = compact ? 'staff-verified-badge--compact' : 'staff-verified-badge--detailed';
    const classNames = ['staff-verified-badge', sizeClass, extraClass].filter(Boolean).join(' ');

    if (!clickable) {
        return `<span class="${classNames}" title="${escapeHtml(ariaLabel)}" aria-label="${escapeHtml(ariaLabel)}">${visibleText}</span>`;
    }

    return `<button type="button" class="${classNames}" data-staff-meta="${encodedMeta}" onclick="event.stopPropagation(); window.openStaffBadgeDetailsModalFromEl(this);" title="${escapeHtml(ariaLabel)}" aria-label="${escapeHtml(ariaLabel)}">${visibleText}</button>`;
}

function ensureStaffDetailsModal() {
    let modal = document.getElementById('staff-badge-details-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'staff-badge-details-modal';
    modal.className = 'hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'staff-details-modal-title');
    modal.style.cssText = 'position: fixed; inset: 0; background: rgba(9, 13, 22, 0.88); z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 16px; backdrop-filter: blur(6px);';
    modal.innerHTML = `
        <div class="container-box staff-modal-card" style="width: 100%; max-width: 400px; margin: 0;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 10px;">
                <h3 id="staff-details-modal-title" style="font-size: 16px; font-weight: 900; margin: 0; color: var(--text);">🏛️ Offizielle Hochschul-Verifizierung</h3>
                <button type="button" onclick="window.closeStaffBadgeDetailsModal()" aria-label="Schließen" style="background: transparent; border: none; color: var(--text-muted); font-size: 18px; cursor: pointer;">✕</button>
            </div>
            <div id="staff-details-modal-body" style="font-size: 12px; line-height: 1.5; color: var(--text);"></div>
            <button type="button" class="btn btn-secondary" onclick="window.closeStaffBadgeDetailsModal()" style="margin-top: 14px;">Schließen</button>
        </div>
    `;
    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            window.closeStaffBadgeDetailsModal();
        }
    });
    document.body.appendChild(modal);
    return modal;
}

window.openStaffBadgeDetailsModalFromEl = function(btnEl) {
    if (!btnEl) return;
    let meta = {};
    try {
        meta = JSON.parse(btnEl.getAttribute('data-staff-meta') || '{}');
    } catch (_e) {}

    const modal = ensureStaffDetailsModal();
    const body = document.getElementById('staff-details-modal-body');
    if (body) {
        const verifiedDate = meta.staff_verified_at
            ? new Date(meta.staff_verified_at).toLocaleDateString('de-AT')
            : '';

        body.innerHTML = `
            <div class="staff-details-summary">
                <div style="margin-bottom: 10px;">
                    <span class="staff-verified-badge staff-verified-badge--detailed">🏛️ ${escapeHtml(tStaff('staffBadgeFull', 'Offizielle:r Hochschul-Mitarbeiter:in'))}</span>
                </div>
                <p style="margin: 0 0 10px 0; color: var(--text-muted);">
                    ${escapeHtml(tStaff('staffBadgeInfoDesc', 'Dieses Konto wurde von der Campus-Administration offiziell als Mitarbeiter:in einer österreichischen Hochschule bestätigt.'))}
                </p>
                <div class="staff-details-grid">
                    <div><strong>${escapeHtml(tStaff('staffFieldRole', 'Funktion'))}:</strong> ${escapeHtml(meta.staff_role || '-')}</div>
                    <div><strong>${escapeHtml(tStaff('staffFieldInstitution', 'Hochschule'))}:</strong> ${escapeHtml(meta.staff_institution || '-')}</div>
                    ${meta.staff_department ? `<div><strong>${escapeHtml(tStaff('staffFieldDepartment', 'Fachbereich / Abteilung'))}:</strong> ${escapeHtml(meta.staff_department)}</div>` : ''}
                    ${verifiedDate ? `<div><strong>${escapeHtml(tStaff('staffFieldVerifiedAt', 'Verifiziert am'))}:</strong> ${escapeHtml(verifiedDate)}</div>` : ''}
                </div>
            </div>
        `;
    }

    lastFocusedBeforeStaffModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modal.classList.remove('hidden');
    const closeBtn = modal.querySelector('button');
    if (closeBtn instanceof HTMLElement) closeBtn.focus();
};

window.closeStaffBadgeDetailsModal = function() {
    const modal = document.getElementById('staff-badge-details-modal');
    if (modal) modal.classList.add('hidden');
    if (lastFocusedBeforeStaffModal && lastFocusedBeforeStaffModal.isConnected) {
        lastFocusedBeforeStaffModal.focus();
    }
    lastFocusedBeforeStaffModal = null;
};

function ensureStaffVerificationModal() {
    let modal = document.getElementById('staff-verification-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'staff-verification-modal';
    modal.className = 'hidden tab-content';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'staff-verify-modal-title');
    modal.style.cssText = 'align-items: center; justify-content: center; position: fixed; inset: 0; background: rgba(9, 13, 22, 0.9); z-index: 9995; padding: 16px; backdrop-filter: blur(6px);';

    const roleOptions = STAFF_ROLES.map(
        (r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`
    ).join('');

    const instOptions = VIENNA_INSTITUTIONS.map(
        (u) => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`
    ).join('');

    modal.innerHTML = `
        <div class="container-box staff-modal-card" style="width: 100%; max-width: 460px; max-height: 90vh; overflow-y: auto; margin: 0;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 6px;">
                <h3 id="staff-verify-modal-title" style="font-size: 16px; font-weight: 900; margin: 0; color: var(--text);">🏛️ ${escapeHtml(tStaff('staffModalTitle', 'Mitarbeiter-Verifizierung beantragen'))}</h3>
                <button type="button" onclick="window.closeStaffVerificationModal()" aria-label="Schließen" style="background: transparent; border: none; color: var(--text-muted); font-size: 18px; cursor: pointer;">✕</button>
            </div>
            <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 12px; line-height: 1.45;">
                ${escapeHtml(tStaff('staffModalSubtitle', 'Für Professor:innen, Lehrbeauftragte, Studienservice, Dekanat, ÖH und Hochschul-Verwaltung mit offizieller .ac.at-Dienstadresse.'))}
            </p>

            <div id="staff-req-msg" class="msg-box hidden" role="status" aria-live="polite" style="margin-bottom: 10px;"></div>

            <label for="staff-req-institution" style="font-size: 11px; font-weight: 700; color: var(--text-muted);">${escapeHtml(tStaff('staffFieldInstitution', 'Hochschule / Institution'))} *</label>
            <select id="staff-req-institution" style="margin-bottom: 10px;">
                ${instOptions}
                <option value="Andere österreichische Hochschule">Andere österreichische Hochschule</option>
            </select>

            <label for="staff-req-role" style="font-size: 11px; font-weight: 700; color: var(--text-muted);">${escapeHtml(tStaff('staffFieldRole', 'Offizielle Funktion / Rolle'))} *</label>
            <select id="staff-req-role" style="margin-bottom: 10px;">
                ${roleOptions}
            </select>

            <label for="staff-req-department" style="font-size: 11px; font-weight: 700; color: var(--text-muted);">${escapeHtml(tStaff('staffFieldDepartment', 'Institut / Fachbereich / Abteilung'))} *</label>
            <input type="text" id="staff-req-department" placeholder="z. B. Institut für Informatik / Studiendekanat" style="margin-bottom: 10px;">

            <label for="staff-req-email" style="font-size: 11px; font-weight: 700; color: var(--text-muted);">${escapeHtml(tStaff('staffFieldOfficialEmail', 'Offizielle Dienst-E-Mail (.ac.at)'))} *</label>
            <input type="email" id="staff-req-email" placeholder="vorname.nachname@tuwien.ac.at" style="margin-bottom: 10px;">

            <label for="staff-req-note" style="font-size: 11px; font-weight: 700; color: var(--text-muted);">${escapeHtml(tStaff('staffFieldProofNote', 'Nachweis / Link zum Mitarbeiterverzeichnis (optional)'))}</label>
            <textarea id="staff-req-note" rows="2" placeholder="Link zum Hochschul-Profil oder kurze Beschreibung..." style="margin-bottom: 12px; resize: vertical;"></textarea>

            <div style="display: flex; gap: 8px;">
                <button type="button" id="staff-req-submit-btn" class="btn" onclick="window.submitStaffVerificationRequest()" style="margin-top: 0; font-weight: 800;">${escapeHtml(tStaff('staffSubmitBtn', 'Antrag einreichen 🏛️'))}</button>
                <button type="button" class="btn btn-secondary" onclick="window.closeStaffVerificationModal()" style="margin-top: 0; width: auto;">${escapeHtml(tStaff('cancelBtn', 'Abbrechen'))}</button>
            </div>
        </div>
    `;

    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            window.closeStaffVerificationModal();
        }
    });

    document.body.appendChild(modal);
    return modal;
}

function showStaffRequestMsg(text, type = 'error') {
    const box = document.getElementById('staff-req-msg');
    if (!box) return;
    box.textContent = text;
    box.classList.remove('hidden');
    if (type === 'success') {
        box.style.background = 'rgba(16, 185, 129, 0.14)';
        box.style.color = '#10b981';
        box.style.border = '1px solid rgba(16, 185, 129, 0.35)';
    } else {
        box.style.background = 'rgba(239, 68, 68, 0.12)';
        box.style.color = '#ef4444';
        box.style.border = '1px solid rgba(239, 68, 68, 0.3)';
    }
}

export async function openStaffVerificationModal() {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich zuerst ein.');
        return;
    }

    const modal = ensureStaffVerificationModal();
    const msgBox = document.getElementById('staff-req-msg');
    if (msgBox) msgBox.classList.add('hidden');

    const emailInput = document.getElementById('staff-req-email');
    if (emailInput && !emailInput.value.trim()) {
        emailInput.value = state.currentUserEmail;
    }

    const uniSelect = document.getElementById('profile-university');
    const instSelect = document.getElementById('staff-req-institution');
    if (uniSelect && instSelect) {
        const currentUni = uniSelect.value;
        const matched = Array.from(instSelect.options).find(
            (opt) => opt.value.toLowerCase() === String(currentUni || '').toLowerCase()
        );
        if (matched) instSelect.value = matched.value;
    }

    lastFocusedBeforeStaffModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    modal.classList.remove('hidden');
    const firstInput = modal.querySelector('select, input, textarea');
    if (firstInput instanceof HTMLElement) {
        requestAnimationFrame(() => firstInput.focus());
    }
}

export function closeStaffVerificationModal() {
    const modal = document.getElementById('staff-verification-modal');
    if (modal) modal.classList.add('hidden');
    if (lastFocusedBeforeStaffModal && lastFocusedBeforeStaffModal.isConnected) {
        lastFocusedBeforeStaffModal.focus();
    }
    lastFocusedBeforeStaffModal = null;
}

export async function submitStaffVerificationRequest() {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich zuerst ein.');
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        showStaffRequestMsg(tStaff('staffOfflineError', 'Du bist aktuell offline. Der Antrag kann nur mit Internetverbindung gesendet werden.'), 'error');
        return;
    }

    const institution = document.getElementById('staff-req-institution')?.value.trim() || '';
    const staffRole = document.getElementById('staff-req-role')?.value.trim() || '';
    const department = document.getElementById('staff-req-department')?.value.trim() || '';
    const officialEmail = document.getElementById('staff-req-email')?.value.trim() || '';
    const proofNote = document.getElementById('staff-req-note')?.value.trim() || '';

    if (!institution || !staffRole || !department || !officialEmail) {
        showStaffRequestMsg(tStaff('staffMissingFields', 'Bitte fülle alle Pflichtfelder (*) aus.'), 'error');
        return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(officialEmail) || !officialEmail.toLowerCase().endsWith('.ac.at')) {
        showStaffRequestMsg(tStaff('staffInvalidAcAt', 'Bitte gib eine gültige österreichische Hochschul-E-Mail-Adresse (.ac.at) an.'), 'error');
        return;
    }

    if (!validateInputOrAlert(`${department} ${proofNote}`)) {
        return;
    }

    const submitBtn = document.getElementById('staff-req-submit-btn');
    if (submitBtn) submitBtn.disabled = true;

    try {
        const { data: existingPending, error: checkErr } = await _supabase
            .from('staff_verification_requests')
            .select('id, status')
            .eq('user_email', state.currentUserEmail)
            .eq('status', 'pending')
            .maybeSingle();

        if (checkErr) throw checkErr;

        if (existingPending) {
            showStaffRequestMsg(tStaff('staffAlreadyPending', 'Es liegt bereits ein offener Verifizierungsantrag für dein Konto vor.'), 'error');
            return;
        }

        const { error: insErr } = await _supabase
            .from('staff_verification_requests')
            .insert([
                {
                    user_email: state.currentUserEmail,
                    university: institution,
                    staff_role: staffRole,
                    staff_department: department,
                    official_email: officialEmail.toLowerCase(),
                    proof_note: proofNote || null,
                    status: 'pending',
                    created_at: new Date().toISOString()
                }
            ]);

        if (insErr) throw insErr;

        showStaffRequestMsg(tStaff('staffRequestSuccess', 'Dein Verifizierungsantrag wurde erfolgreich eingereicht! Unser Admin-Team prüft ihn in Kürze.'), 'success');
        await loadMyStaffBadgeStatus();

        setTimeout(() => {
            closeStaffVerificationModal();
        }, 1400);
    } catch (err) {
        console.error('Fehler beim Einreichen des Staff-Antrags:', err);
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
            showStaffRequestMsg('Verbindungsfehler beim Einreichen. Bitte erneut versuchen.', 'error');
        } else if (isMissingSchemaError(err)) {
            showStaffRequestMsg('Datenbank-Tabelle staff_verification_requests fehlt noch. Bitte führe das SQL-Update aus schema.sql aus.', 'error');
        } else {
            showStaffRequestMsg('Fehler beim Einreichen: ' + (err.message || 'Unbekannter Fehler'), 'error');
        }
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

function ensureProfileStaffContainers() {
    const studentBadgeBox = document.getElementById('verified-student-badge-container');
    let staffBadgeBox = document.getElementById('verified-staff-badge-container');

    if (!staffBadgeBox && studentBadgeBox && studentBadgeBox.parentElement) {
        staffBadgeBox = document.createElement('div');
        staffBadgeBox.id = 'verified-staff-badge-container';
        staffBadgeBox.style.marginTop = '4px';
        studentBadgeBox.insertAdjacentElement('afterend', staffBadgeBox);
    }

    let profileActionWrap = document.getElementById('profile-staff-verification-box');
    if (!profileActionWrap) {
        const profileTab = document.getElementById('tab-profile');
        const profileCard = profileTab?.querySelector('.profile-header-card');
        if (profileCard) {
            profileActionWrap = document.createElement('div');
            profileActionWrap.id = 'profile-staff-verification-box';
            profileActionWrap.style.cssText = 'margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;';
            profileCard.appendChild(profileActionWrap);
        }
    }

    return { staffBadgeBox, profileActionWrap };
}

export async function loadMyStaffBadgeStatus(preloadedUserRow = null) {
    if (!state.currentUserEmail) return null;

    const { staffBadgeBox, profileActionWrap } = ensureProfileStaffContainers();
    let userRow = preloadedUserRow;

    if (!userRow) {
        userRow = await getStaffMetaForEmail(state.currentUserEmail, isDeviceOnline());
    } else {
        userRow = cacheStaffMeta(state.currentUserEmail, userRow);
    }

    if (staffBadgeBox) {
        staffBadgeBox.innerHTML = userRow?.is_staff_verified
            ? renderStaffBadgeHtml(userRow, { compact: false, showDetails: true, clickable: true })
            : '';
    }

    if (!profileActionWrap) return userRow;

    if (userRow?.is_staff_verified) {
        profileActionWrap.innerHTML = `
            <span style="font-size: 11px; font-weight: 700; color: var(--text-muted);">
                🏛️ ${escapeHtml(tStaff('staffProfileVerifiedText', 'Offizieller Hochschul-Mitarbeiter-Status aktiv'))}
            </span>
            ${renderStaffBadgeHtml(userRow, { compact: true, clickable: true })}
        `;
        return userRow;
    }

    let latestRequest = null;
    if (isDeviceOnline()) {
        try {
            const { data, error } = await _supabase
                .from('staff_verification_requests')
                .select('*')
                .eq('user_email', state.currentUserEmail)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

            if (!error && data) {
                latestRequest = data;
            }
        } catch (_e) {}
    }

    if (latestRequest?.status === 'pending') {
        profileActionWrap.innerHTML = `
            <span class="staff-status-pill staff-status-pill--pending">
                ⏳ ${escapeHtml(tStaff('staffStatusPending', 'Mitarbeiter-Verifizierung wird geprüft'))}
            </span>
            <span style="font-size: 10px; color: var(--text-muted);">
                ${escapeHtml(latestRequest.staff_role)} • ${escapeHtml(latestRequest.university)}
            </span>
        `;
    } else if (latestRequest?.status === 'rejected') {
        const reason = latestRequest.rejection_reason
            ? ` (${escapeHtml(latestRequest.rejection_reason)})`
            : '';
        profileActionWrap.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 180px;">
                <span class="staff-status-pill staff-status-pill--rejected">
                    ✕ ${escapeHtml(tStaff('staffStatusRejected', 'Letzter Antrag abgelehnt'))}${reason}
                </span>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.openStaffVerificationModal()" style="width: auto; margin: 0; font-size: 11px; padding: 6px 12px;">
                🏛️ ${escapeHtml(tStaff('staffRetryBtn', 'Erneut beantragen'))}
            </button>
        `;
    } else {
        profileActionWrap.innerHTML = `
            <span style="font-size: 11px; color: var(--text-muted); font-weight: 600;">
                ${escapeHtml(tStaff('staffProfilePrompt', 'Offizielle:r Mitarbeiter:in einer Hochschule?'))}
            </span>
            <button type="button" id="profile-staff-verify-btn" class="btn btn-secondary btn-sm" onclick="window.openStaffVerificationModal()" style="width: auto; margin: 0; font-size: 11px; padding: 6px 12px;">
                🏛️ ${escapeHtml(tStaff('staffApplyBtn', 'Mitarbeiter-Badge beantragen'))}
            </button>
        `;
    }

    return userRow;
}

function ensureAdminStaffPanelContainer() {
    let section = document.getElementById('admin-staff-verification-section');
    if (section) return section;

    const adminTabBox = document.querySelector('#tab-admin .container-box');
    if (!adminTabBox) return null;

    section = document.createElement('div');
    section.id = 'admin-staff-verification-section';
    section.className = 'admin-staff-panel';
    section.style.cssText = 'background: rgba(14, 165, 233, 0.08); border: 1px solid rgba(14, 165, 233, 0.35); border-radius: 12px; padding: 12px; margin-bottom: 14px;';

    const integrityBtn = document.getElementById('admin-integrity-check-btn');
    const integrityBlock = integrityBtn?.closest('div');
    if (integrityBlock && integrityBlock.parentElement === adminTabBox) {
        integrityBlock.insertAdjacentElement('afterend', section);
    } else {
        adminTabBox.appendChild(section);
    }
    return section;
}

export async function loadStaffVerificationAdminPanel() {
    if (!isAdminEmail(state.currentUserEmail)) {
        const { data: me } = await safeAsyncAction(
            () => _supabase.from('users').select('is_admin, role').eq('email', state.currentUserEmail).maybeSingle(),
            { silent: true }
        );
        if (!me?.is_admin && me?.role !== 'admin') return;
    }

    const panel = ensureAdminStaffPanelContainer();
    if (!panel) return;

    const roleOptions = STAFF_ROLES.map(
        (r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`
    ).join('');
    const instOptions = VIENNA_INSTITUTIONS.map(
        (u) => `<option value="${escapeHtml(u)}">${escapeHtml(u)}</option>`
    ).join('');

    panel.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px;">
            <h4 style="font-size: 13px; font-weight: 900; color: var(--text); margin: 0;">🏛️ Hochschul-Mitarbeiter-Verifizierung (Punkt 35)</h4>
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.loadStaffVerificationAdminPanel()" style="width: auto; margin: 0; padding: 4px 10px; font-size: 10px;">🔄 Aktualisieren</button>
        </div>
        <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 10px;">
            Prüfe Verifizierungsanträge von Hochschul-Personal oder vergib/entziehe den offiziellen Mitarbeiter-Badge direkt.
        </p>

        <div id="admin-staff-requests-list" style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 12px;">
            <p style="font-size: 11px; color: var(--text-muted);">Lade Anträge...</p>
        </div>

        <details style="background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 10px; padding: 10px; margin-bottom: 10px;">
            <summary style="font-size: 12px; font-weight: 800; cursor: pointer; color: var(--text);">⚡ Direkt-Verifizierung / Entzug nach E-Mail oder @Handle</summary>
            <div style="margin-top: 10px; display: flex; flex-direction: column; gap: 6px;">
                <input type="text" id="admin-staff-direct-target" aria-label="E-Mail oder @Handle" placeholder="E-Mail (name@uni.ac.at) oder @handle" style="margin: 0; font-size: 11px;">
                <select id="admin-staff-direct-inst" aria-label="Hochschule" style="margin: 0; font-size: 11px;">${instOptions}</select>
                <select id="admin-staff-direct-role" aria-label="Funktion" style="margin: 0; font-size: 11px;">${roleOptions}</select>
                <input type="text" id="admin-staff-direct-dept" aria-label="Fachbereich oder Abteilung" placeholder="Fachbereich / Abteilung (z. B. Studienservice)" style="margin: 0; font-size: 11px;">
                <div style="display: flex; gap: 6px; margin-top: 4px; flex-wrap: wrap;">
                    <button type="button" class="btn btn-sm" onclick="window.adminAssignStaffBadgeDirectly()" style="margin: 0; width: auto; flex: 1; font-size: 11px;">🏛️ Badge vergeben</button>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.adminRevokeStaffBadgeFromInput()" style="margin: 0; width: auto; font-size: 11px; color: var(--danger);">🚫 Entziehen</button>
                </div>
            </div>
        </details>

        <div id="admin-staff-verified-users-list" style="display: flex; flex-direction: column; gap: 6px;"></div>
    `;

    if (!isDeviceOnline()) {
        const reqList = document.getElementById('admin-staff-requests-list');
        if (reqList) {
            reqList.innerHTML = '<p style="font-size: 11px; color: var(--text-muted);">Offline – Anträge können erst mit Internetverbindung geladen werden.</p>';
        }
        return;
    }

    try {
        const { data: requests, error: reqErr } = await _supabase
            .from('staff_verification_requests')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(30);

        const reqList = document.getElementById('admin-staff-requests-list');
        if (reqList) {
            if (reqErr) {
                reqList.innerHTML = isMissingSchemaError(reqErr)
                    ? '<p style="font-size: 11px; color: #f59e0b;">Hinweis: Bitte zuerst das SQL-Update aus <code>schema.sql</code> in Supabase ausführen.</p>'
                    : `<p style="font-size: 11px; color: #ef4444;">Fehler beim Laden der Anträge: ${escapeHtml(reqErr.message)}</p>`;
            } else if (!requests || requests.length === 0) {
                reqList.innerHTML = '<p style="font-size: 11px; color: var(--text-muted);">Aktuell keine Verifizierungsanträge vorhanden.</p>';
            } else {
                const pendingFirst = [...requests].sort((a, b) => {
                    if (a.status === 'pending' && b.status !== 'pending') return -1;
                    if (a.status !== 'pending' && b.status === 'pending') return 1;
                    return 0;
                });

                reqList.innerHTML = pendingFirst.map((req) => {
                    const statusBadge =
                        req.status === 'approved'
                            ? '<span class="staff-status-pill staff-status-pill--approved">✅ Genehmigt</span>'
                            : req.status === 'rejected'
                                ? '<span class="staff-status-pill staff-status-pill--rejected">✕ Abgelehnt</span>'
                                : '<span class="staff-status-pill staff-status-pill--pending">⏳ Offen</span>';

                    const actionsHtml = req.status === 'pending'
                        ? `
                            <div style="display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap;">
                                <button type="button" class="btn btn-sm" onclick="window.approveStaffVerificationRequest('${escapeHtml(req.id)}')" style="margin: 0; width: auto; padding: 6px 10px; font-size: 11px;">✅ Verifizieren</button>
                                <button type="button" class="btn btn-secondary btn-sm" onclick="window.rejectStaffVerificationRequest('${escapeHtml(req.id)}')" style="margin: 0; width: auto; padding: 6px 10px; font-size: 11px; color: var(--danger);">✕ Ablehnen</button>
                            </div>
                        `
                        : '';

                    return `
                        <div style="background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 10px; padding: 10px; font-size: 11px;">
                            <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-bottom: 4px; flex-wrap: wrap;">
                                <strong style="color: var(--text);">${escapeHtml(req.user_email)}</strong>
                                ${statusBadge}
                            </div>
                            <div style="color: var(--text-muted); line-height: 1.4;">
                                <div>🏛️ <strong>${escapeHtml(req.university)}</strong> • ${escapeHtml(req.staff_role)}</div>
                                <div>📂 ${escapeHtml(req.staff_department)} • ✉️ ${escapeHtml(req.official_email)}</div>
                                ${req.proof_note ? `<div style="margin-top: 3px;">🔗 ${escapeHtml(req.proof_note)}</div>` : ''}
                                ${req.rejection_reason ? `<div style="margin-top: 3px; color: var(--danger);">Grund: ${escapeHtml(req.rejection_reason)}</div>` : ''}
                            </div>
                            ${actionsHtml}
                        </div>
                    `;
                }).join('');
            }
        }

        const { data: verifiedUsers, error: usersErr } = await _supabase
            .from('users')
            .select('email, full_name, username, university, is_staff_verified, staff_role, staff_department, staff_institution, staff_verified_at')
            .eq('is_staff_verified', true)
            .order('staff_verified_at', { ascending: false })
            .limit(25);

        const verifiedListEl = document.getElementById('admin-staff-verified-users-list');
        if (verifiedListEl && !usersErr) {
            const list = verifiedUsers || [];
            list.forEach((u) => cacheStaffMeta(u.email, u));
            if (list.length === 0) {
                verifiedListEl.innerHTML = '<p style="font-size: 11px; color: var(--text-muted);">Noch keine verifizierten Hochschul-Mitarbeiter:innen.</p>';
            } else {
                verifiedListEl.innerHTML = `
                    <div style="font-size: 11px; font-weight: 800; color: var(--text); margin-bottom: 2px;">Aktiv verifizierte Hochschul-Mitarbeiter:innen (${list.length}):</div>
                    ${list.map((u) => `
                        <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; background: var(--surface-subtle); border: 1px solid var(--border); font-size: 11px; flex-wrap: wrap;">
                            <div>
                                <div style="font-weight: 700; color: var(--text);">${escapeHtml(u.full_name || u.email)} (${escapeHtml(u.email)})</div>
                                <div style="margin-top: 2px;">${renderStaffBadgeHtml(u, { compact: false, showDetails: true, clickable: false })}</div>
                            </div>
                            <button type="button" class="btn btn-secondary btn-sm" onclick="window.adminRevokeStaffBadge('${escapeHtml(u.email)}')" style="margin: 0; width: auto; padding: 5px 10px; font-size: 10px; color: var(--danger);">Entziehen</button>
                        </div>
                    `).join('')}
                `;
            }
        }
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
    }
}

async function notifyStaffVerificationDecision(recipientEmail, approved, reason = '') {
    try {
        await _supabase.from('notifications').insert([
            {
                id: crypto.randomUUID(),
                recipient_email: recipientEmail,
                actor_email: state.currentUserEmail || 'office@pure-logic.at',
                type: 'staff_verification',
                preview_text: approved
                    ? 'Dein offizieller Hochschul-Mitarbeiter-Badge wurde freigeschaltet! 🏛️'
                    : `Dein Mitarbeiter-Verifizierungsantrag wurde abgelehnt${reason ? ': ' + reason : '.'}`,
                is_read: false,
                created_at: new Date().toISOString()
            }
        ]);
    } catch (_e) {}
}

window.approveStaffVerificationRequest = async function(requestId) {
    if (!requestId || !isDeviceOnline()) {
        if (!isDeviceOnline()) renderOfflineBanner(true);
        return;
    }

    try {
        const { data: req, error: fetchErr } = await _supabase
            .from('staff_verification_requests')
            .select('*')
            .eq('id', requestId)
            .single();

        if (fetchErr || !req) throw fetchErr || new Error('Antrag nicht gefunden');

        const nowIso = new Date().toISOString();
        const reviewer = state.currentUserEmail || 'admin';

        const { error: userErr } = await _supabase
            .from('users')
            .update({
                is_staff_verified: true,
                staff_role: req.staff_role,
                staff_department: req.staff_department,
                staff_institution: req.university,
                staff_verified_at: nowIso,
                staff_verified_by: reviewer
            })
            .eq('email', req.user_email);

        if (userErr) throw userErr;

        const { error: updReqErr } = await _supabase
            .from('staff_verification_requests')
            .update({
                status: 'approved',
                reviewed_by: reviewer,
                reviewed_at: nowIso
            })
            .eq('id', requestId);

        if (updReqErr) throw updReqErr;

        cacheStaffMeta(req.user_email, {
            email: req.user_email,
            is_staff_verified: true,
            staff_role: req.staff_role,
            staff_department: req.staff_department,
            staff_institution: req.university,
            staff_verified_at: nowIso
        });

        await notifyStaffVerificationDecision(req.user_email, true);
        if (normalizeEmail(req.user_email) === normalizeEmail(state.currentUserEmail)) {
            await loadMyStaffBadgeStatus();
        }
        await loadStaffVerificationAdminPanel();
        alert(`Mitarbeiter-Badge für ${req.user_email} vergeben! 🏛️`);
    } catch (err) {
        console.error('Approve Staff-Request Fehler:', err);
        alert('Fehler beim Verifizieren: ' + (err.message || 'Unbekannter Fehler'));
    }
};

window.rejectStaffVerificationRequest = async function(requestId) {
    if (!requestId || !isDeviceOnline()) {
        if (!isDeviceOnline()) renderOfflineBanner(true);
        return;
    }

    const reason = window.prompt('Optionaler Ablehnungsgrund (wird dem Antragsteller angezeigt):', '') ?? '';
    if (!validateInputOrAlert(reason)) return;

    try {
        const { data: req, error: fetchErr } = await _supabase
            .from('staff_verification_requests')
            .select('user_email')
            .eq('id', requestId)
            .single();

        if (fetchErr || !req) throw fetchErr || new Error('Antrag nicht gefunden');

        const { error: updErr } = await _supabase
            .from('staff_verification_requests')
            .update({
                status: 'rejected',
                rejection_reason: reason.trim() || null,
                reviewed_by: state.currentUserEmail || 'admin',
                reviewed_at: new Date().toISOString()
            })
            .eq('id', requestId);

        if (updErr) throw updErr;

        await notifyStaffVerificationDecision(req.user_email, false, reason.trim());
        await loadStaffVerificationAdminPanel();
        alert('Antrag abgelehnt.');
    } catch (err) {
        console.error('Reject Staff-Request Fehler:', err);
        alert('Fehler beim Ablehnen: ' + (err.message || 'Unbekannter Fehler'));
    }
};

async function resolveTargetEmail(targetRaw) {
    const clean = String(targetRaw || '').trim();
    if (!clean) return '';

    if (clean.includes('@') && !clean.startsWith('@')) {
        return clean.toLowerCase();
    }

    const handle = clean.replace(/^@+/, '').toLowerCase();
    const { data } = await _supabase
        .from('users')
        .select('email')
        .ilike('username', handle)
        .maybeSingle();

    return data?.email || '';
}

window.adminAssignStaffBadgeDirectly = async function() {
    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert('Offline – Aktion nicht möglich.');
        return;
    }

    const targetRaw = document.getElementById('admin-staff-direct-target')?.value.trim() || '';
    const institution = document.getElementById('admin-staff-direct-inst')?.value.trim() || '';
    const role = document.getElementById('admin-staff-direct-role')?.value.trim() || '';
    const dept = document.getElementById('admin-staff-direct-dept')?.value.trim() || '';

    if (!targetRaw || !institution || !role) {
        alert('Bitte Zielkonto, Hochschule und Funktion angeben.');
        return;
    }

    if (!validateInputOrAlert(dept)) return;

    try {
        const targetEmail = await resolveTargetEmail(targetRaw);
        if (!targetEmail) {
            alert('Kein Benutzerkonto zu dieser E-Mail oder diesem @Handle gefunden.');
            return;
        }

        const nowIso = new Date().toISOString();
        const { error } = await _supabase
            .from('users')
            .update({
                is_staff_verified: true,
                staff_role: role,
                staff_department: dept || null,
                staff_institution: institution,
                staff_verified_at: nowIso,
                staff_verified_by: state.currentUserEmail || 'admin'
            })
            .eq('email', targetEmail);

        if (error) throw error;

        cacheStaffMeta(targetEmail, {
            email: targetEmail,
            is_staff_verified: true,
            staff_role: role,
            staff_department: dept,
            staff_institution: institution,
            staff_verified_at: nowIso
        });

        await notifyStaffVerificationDecision(targetEmail, true);
        if (normalizeEmail(targetEmail) === normalizeEmail(state.currentUserEmail)) {
            await loadMyStaffBadgeStatus();
        }
        await loadStaffVerificationAdminPanel();
        alert(`Offizieller Mitarbeiter-Badge direkt an ${targetEmail} vergeben! 🏛️`);
    } catch (err) {
        alert('Fehler bei Direkt-Verifizierung: ' + (err.message || 'Unbekannter Fehler'));
    }
};

window.adminRevokeStaffBadge = async function(targetEmailOrHandle) {
    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert('Offline – Aktion nicht möglich.');
        return;
    }

    try {
        const targetEmail = await resolveTargetEmail(targetEmailOrHandle);
        if (!targetEmail) {
            alert('Kein Benutzerkonto gefunden.');
            return;
        }

        const { error } = await _supabase
            .from('users')
            .update({
                is_staff_verified: false,
                staff_role: null,
                staff_department: null,
                staff_institution: null,
                staff_verified_at: null,
                staff_verified_by: null
            })
            .eq('email', targetEmail);

        if (error) throw error;

        cacheStaffMeta(targetEmail, {
            email: targetEmail,
            is_staff_verified: false
        });

        if (normalizeEmail(targetEmail) === normalizeEmail(state.currentUserEmail)) {
            await loadMyStaffBadgeStatus();
        }
        await loadStaffVerificationAdminPanel();
        alert(`Mitarbeiter-Badge für ${targetEmail} wurde entzogen.`);
    } catch (err) {
        alert('Fehler beim Entziehen: ' + (err.message || 'Unbekannter Fehler'));
    }
};

window.adminRevokeStaffBadgeFromInput = function() {
    const targetRaw = document.getElementById('admin-staff-direct-target')?.value.trim() || '';
    if (!targetRaw) {
        alert('Bitte E-Mail oder @Handle eingeben.');
        return;
    }
    window.adminRevokeStaffBadge(targetRaw);
};

// Esc-Steuerung für eigene Modals
document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const detailsModal = document.getElementById('staff-badge-details-modal');
    if (detailsModal && !detailsModal.classList.contains('hidden')) {
        window.closeStaffBadgeDetailsModal();
        return;
    }
    const reqModal = document.getElementById('staff-verification-modal');
    if (reqModal && !reqModal.classList.contains('hidden')) {
        window.closeStaffVerificationModal();
    }
});

// Globale Exports
window.renderStaffBadgeHtml = renderStaffBadgeHtml;
window.prefetchStaffBadges = prefetchStaffBadges;
window.getStaffMetaForEmail = getStaffMetaForEmail;
window.openStaffVerificationModal = openStaffVerificationModal;
window.closeStaffVerificationModal = closeStaffVerificationModal;
window.submitStaffVerificationRequest = submitStaffVerificationRequest;
window.loadMyStaffBadgeStatus = loadMyStaffBadgeStatus;
window.loadStaffVerificationAdminPanel = loadStaffVerificationAdminPanel;