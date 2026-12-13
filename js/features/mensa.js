// js/features/mensa.js - Uni-Mensa-Speiseplan-Integration (Punkt 40)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError, safeAsyncAction } from '../network.js';
import { prefetchStaffBadges, renderStaffBadgeHtml, getStaffMetaForEmail } from './staff-verification.js';

const MENSA_CACHE_KEY = 'pure_logic_mensa_cache_v1';
const MENSA_VOTES_CACHE_PREFIX = 'pure_logic_mensa_votes_v1_';

const MENSA_LOCATIONS = [
    {
        uniKey: 'Universität Wien',
        uniLabel: 'Universität Wien',
        mensaName: 'Mensa NIG & Juridicum',
        address: 'Universitätsstraße 7, 1010 Wien',
        hours: 'Mo–Fr 11:00–14:30'
    },
    {
        uniKey: 'TU Wien',
        uniLabel: 'TU Wien',
        mensaName: 'TU Mensa Freihaus',
        address: 'Wiedner Hauptstraße 8–10, 1040 Wien',
        hours: 'Mo–Fr 11:00–14:30'
    },
    {
        uniKey: 'Wirtschaftsuniversität Wien (WU)',
        uniLabel: 'WU Wien',
        mensaName: 'Mensa Campus WU',
        address: 'Welthandelsplatz 1, 1020 Wien',
        hours: 'Mo–Fr 11:00–14:30'
    },
    {
        uniKey: 'MedUni Wien',
        uniLabel: 'MedUni Wien',
        mensaName: 'AKH Mensa & Café',
        address: 'Währinger Gürtel 18–20, 1090 Wien',
        hours: 'Mo–Fr 11:00–14:00'
    },
    {
        uniKey: 'boku',
        uniLabel: 'BOKU Wien',
        mensaName: 'Mensa Türkenschanze',
        address: 'Gregor-Mendel-Straße 33, 1180 Wien',
        hours: 'Mo–Fr 11:00–14:00'
    },
    {
        uniKey: 'FH Wien',
        uniLabel: 'FH Wien',
        mensaName: 'Campus Bistro Währing',
        address: 'Währinger Gürtel 97, 1180 Wien',
        hours: 'Mo–Fr 11:00–14:30'
    }
];

const FALLBACK_WEEKLY_DISHES = {
    1: [
        { diet: 'classic', title: 'Wiener Putenschnitzel mit Petersilkartoffeln', desc: 'Knusprig paniert, dazu Preiselbeeren & Zitrone', price: '€ 6,40', allergens: 'A, C' },
        { diet: 'veggie',  title: 'Käsespätzle mit Röstzwiebeln & grünem Salat', desc: 'Mit würzigem Bergkäse überbacken', price: '€ 5,60', allergens: 'A, C, G' },
        { diet: 'vegan',   title: 'Rotes Thai-Kokos-Curry mit Jasminreis', desc: 'Mit Kichererbsen, Brokkoli, Paprika & Koriander', price: '€ 5,80', allergens: 'F' },
        { diet: 'soup',    title: 'Kräftige Frittatensuppe', desc: 'Mit frischem Schnittlauch', price: '€ 2,20', allergens: 'A, C, G, L' }
    ],
    2: [
        { diet: 'classic', title: 'Rindsgeschnetzeltes Stroganoff mit Reis', desc: 'In feiner Champignon-Rahmsauce', price: '€ 6,50', allergens: 'G, L, O' },
        { diet: 'veggie',  title: 'Spinat-Ricotta-Tortellini mit Salbeibutter', desc: 'Mit geriebenem Hartkäse', price: '€ 5,70', allergens: 'A, C, G' },
        { diet: 'vegan',   title: 'Falafel-Bowl mit Hummus & Tabouleh', desc: 'Dazu Tahini-Zitronen-Dressing & Granatapfel', price: '€ 5,90', allergens: 'A, N' },
        { diet: 'dessert', title: 'Topfenstrudel mit Vanillesauce', desc: 'Ofenfrisch serviert', price: '€ 2,60', allergens: 'A, C, G' }
    ],
    3: [
        { diet: 'classic', title: 'Gegrilltes Hühnerfilet mit Kräuterjus & Polenta', desc: 'Dazu geschmortes Ratatouille-Gemüse', price: '€ 6,30', allergens: 'L, O' },
        { diet: 'veggie',  title: 'Gemüse-Lasagne mit Mozzarella überbacken', desc: 'Mit Tomaten-Basilikum-Sugo', price: '€ 5,80', allergens: 'A, G, L' },
        { diet: 'vegan',   title: 'Linsen-Bolognese mit Vollkorn-Penne', desc: 'Herzhaft gewürzt mit Kräutern & Cashew-Topping', price: '€ 5,50', allergens: 'A, H' },
        { diet: 'soup',    title: 'Kürbiscremesuppe mit Kernöl', desc: 'Mit gerösteten Kürbiskernen', price: '€ 2,40', allergens: 'G, L' }
    ],
    4: [
        { diet: 'classic', title: 'Gebackenes Seelachsfilet mit Erdäpfelsalat', desc: 'Mit hausgemachter Sauce Tartare', price: '€ 6,60', allergens: 'A, C, D, G, M' },
        { diet: 'veggie',  title: 'Chili sin Carne mit Sauerrahm & Gebäck', desc: 'Mit Kidneybohnen, Mais & Räucherpaprika', price: '€ 5,50', allergens: 'A, G' },
        { diet: 'vegan',   title: 'Tofu Teriyaki mit Sesam-Udon-Nudeln', desc: 'Mit Pak Choi, Karotten & Frühlingszwiebeln', price: '€ 5,90', allergens: 'A, F, N' },
        { diet: 'dessert', title: 'Kaiserschmarrn mit Zwetschkenröster', desc: 'Mit Staubzucker bestreut', price: '€ 2,90', allergens: 'A, C, G' }
    ],
    5: [
        { diet: 'classic', title: 'Rindsgulasch mit Semmelknödel', desc: 'Langsam geschmort nach Wiener Art', price: '€ 6,70', allergens: 'A, C, G' },
        { diet: 'veggie',  title: 'Gnocchi alla Sorrentina mit Basilikum', desc: 'In Tomaten-Mozzarella-Sauce', price: '€ 5,60', allergens: 'A, G' },
        { diet: 'vegan',   title: 'Kichererbsen-Spinat-Dal mit Naan-Brot', desc: 'Mit Kreuzkümmel, Ingwer & frischem Koriander', price: '€ 5,70', allergens: 'A' },
        { diet: 'soup',    title: 'Klare Gemüsesuppe mit Grießnockerl', desc: 'Täglich frisch gekocht', price: '€ 2,20', allergens: 'A, C, L' }
    ]
};

let dbMenus = [];
let voteCountsMap = new Map();
let myVotedIds = new Set();
let selectedDateIso = getLocalDateIso(new Date());
let selectedUniFilter = 'all';
let selectedDietFilter = 'all';
let searchQuery = '';
let previousFocusMensa = null;
let mensaEventsBound = false;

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

function getLocalDateIso(dateObj) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function shiftIsoDate(isoStr, deltaDays) {
    const [y, m, d] = String(isoStr || getLocalDateIso(new Date())).split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    dt.setDate(dt.getDate() + deltaDays);
    return getLocalDateIso(dt);
}

function formatReadableDate(isoStr) {
    try {
        const [y, m, d] = String(isoStr).split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        return dt.toLocaleDateString('de-AT', {
            weekday: 'short',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        });
    } catch (_e) {
        return isoStr;
    }
}

function isCurrentUserAdmin() {
    const email = (state.currentUserEmail || '').trim().toLowerCase();
    return email === 'office@pure-logic.at' || email.includes('admin');
}

function getMensaMetaByUni(uniKey) {
    return MENSA_LOCATIONS.find((m) => m.uniKey === uniKey) || null;
}

function getDietMeta(dietType) {
    switch (dietType) {
        case 'veggie':
            return { icon: '🌱', label: t('mensaDietVeggie', 'Vegetarisch'), cls: 'is-veggie' };
        case 'vegan':
            return { icon: '🌿', label: t('mensaDietVegan', 'Vegan'), cls: 'is-vegan' };
        case 'soup':
            return { icon: '🍲', label: t('mensaDietSoup', 'Suppe'), cls: 'is-soup' };
        case 'dessert':
            return { icon: '🍰', label: t('mensaDietDessert', 'Dessert'), cls: 'is-dessert' };
        case 'classic':
        default:
            return { icon: '🍖', label: t('mensaDietClassic', 'Klassik'), cls: 'is-classic' };
    }
}

function readCachedMenus() {
    try {
        const raw = localStorage.getItem(MENSA_CACHE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
        return [];
    }
}

function writeCachedMenus(list) {
    try {
        if (!Array.isArray(list)) return;
        localStorage.setItem(MENSA_CACHE_KEY, JSON.stringify(list.slice(0, 120)));
    } catch (_e) {}
}

function getVotesCacheKey() {
    const email = (state.currentUserEmail || 'guest').trim().toLowerCase();
    return `${MENSA_VOTES_CACHE_PREFIX}${email}`;
}

function readCachedVotes() {
    try {
        const raw = localStorage.getItem(getVotesCacheKey());
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(parsed) ? parsed : []);
    } catch (_e) {
        return new Set();
    }
}

function writeCachedVotes(idSet) {
    try {
        localStorage.setItem(getVotesCacheKey(), JSON.stringify(Array.from(idSet)));
    } catch (_e) {}
}

function buildFallbackDishesForSelection(dateIso, uniKey) {
    const [y, m, d] = String(dateIso).split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    const dayOfWeek = dt.getDay(); // 0=So .. 6=Sa
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const planDay = isWeekend ? 1 : dayOfWeek;
    const baseDishes = FALLBACK_WEEKLY_DISHES[planDay] || FALLBACK_WEEKLY_DISHES[1];

    const targetLocations = uniKey === 'all'
        ? MENSA_LOCATIONS
        : MENSA_LOCATIONS.filter((loc) => loc.uniKey === uniKey);

    const list = [];
    targetLocations.forEach((loc, locIdx) => {
        baseDishes.forEach((dish, dishIdx) => {
            // Für eine kompaktere "Alle Mensen"-Ansicht pro Mensa die ersten 2–3 oder alle bei Einzelauswahl anzeigen
            if (uniKey === 'all' && dishIdx > 2) return;
            const rotated = baseDishes[(dishIdx + locIdx) % baseDishes.length];
            list.push({
                id: `fallback_${dateIso}_${loc.uniKey}_${rotated.diet}_${dishIdx}`,
                university: loc.uniKey,
                mensa_name: loc.mensaName,
                menu_date: dateIso,
                dish_title: rotated.title,
                dish_description: rotated.desc,
                diet_type: rotated.diet,
                price_student: rotated.price,
                allergens: rotated.allergens,
                isFallback: true,
                isWeekendPreview: isWeekend
            });
        });
    });

    return list;
}

function ensureCampusMensaModal() {
    let modal = document.getElementById('campus-mensa-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'campus-mensa-modal';
    modal.className = 'hidden mensa-modal-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'campus-mensa-modal-title');

    const uniOptionsHtml = MENSA_LOCATIONS
        .map((m) => `<option value="${escapeHtml(m.uniKey)}">${escapeHtml(m.uniLabel)} – ${escapeHtml(m.mensaName)}</option>`)
        .join('');

    modal.innerHTML = `
        <div class="container-box mensa-modal-shell">
            <div class="mensa-modal-header">
                <div>
                    <h3 id="campus-mensa-modal-title" class="mensa-modal-title">🍽️ ${escapeHtml(t('mensaModalTitle', 'Uni-Mensa Speiseplan'))}</h3>
                    <p class="mensa-modal-subtitle">${escapeHtml(t('mensaModalSubtitle', 'Tagesaktuelle Menüs, Preise, Allergene & Öffnungszeiten der Wiener Mensen'))}</p>
                </div>
                <div class="mensa-header-actions">
                    <button type="button" id="mensa-toggle-create-btn" class="btn btn-sm">+ ${escapeHtml(t('mensaAddDishBtn', 'Menü melden'))}</button>
                    <button type="button" id="mensa-close-btn" class="mensa-close-btn" aria-label="${escapeHtml(t('closeBtn', 'Schließen'))}">✕</button>
                </div>
            </div>

            <div id="mensa-create-form-panel" class="hidden mensa-create-panel">
                <h4 class="mensa-form-heading">✍️ ${escapeHtml(t('mensaFormTitle', 'Aktuelles Mensa-Gericht eintragen'))}</h4>
                <div class="mensa-form-grid-2">
                    <div>
                        <label for="mensa-form-uni" class="campus-field-label">${escapeHtml(t('mensaFieldUni', 'Hochschule *'))}</label>
                        <select id="mensa-form-uni">
                            ${MENSA_LOCATIONS.map((m) => `<option value="${escapeHtml(m.uniKey)}">${escapeHtml(m.uniLabel)}</option>`).join('')}
                        </select>
                    </div>
                    <div>
                        <label for="mensa-form-mensa-name" class="campus-field-label">${escapeHtml(t('mensaFieldLocationName', 'Mensa-Standort *'))}</label>
                        <input type="text" id="mensa-form-mensa-name" placeholder="z. B. Mensa Freihaus">
                    </div>
                </div>

                <div class="mensa-form-grid-3">
                    <div>
                        <label for="mensa-form-date" class="campus-field-label">${escapeHtml(t('mensaFieldDate', 'Datum *'))}</label>
                        <input type="date" id="mensa-form-date" value="${escapeHtml(selectedDateIso)}">
                    </div>
                    <div>
                        <label for="mensa-form-diet" class="campus-field-label">${escapeHtml(t('mensaFieldDiet', 'Kategorie *'))}</label>
                        <select id="mensa-form-diet">
                            <option value="classic">🍖 ${escapeHtml(t('mensaDietClassic', 'Klassik'))}</option>
                            <option value="veggie">🌱 ${escapeHtml(t('mensaDietVeggie', 'Vegetarisch'))}</option>
                            <option value="vegan">🌿 ${escapeHtml(t('mensaDietVegan', 'Vegan'))}</option>
                            <option value="soup">🍲 ${escapeHtml(t('mensaDietSoup', 'Suppe'))}</option>
                            <option value="dessert">🍰 ${escapeHtml(t('mensaDietDessert', 'Dessert'))}</option>
                        </select>
                    </div>
                    <div>
                        <label for="mensa-form-price" class="campus-field-label">${escapeHtml(t('mensaFieldPrice', 'Studi-Preis'))}</label>
                        <input type="text" id="mensa-form-price" placeholder="z. B. € 5,90">
                    </div>
                </div>

                <div class="mensa-form-grid-2">
                    <div>
                        <label for="mensa-form-title" class="campus-field-label">${escapeHtml(t('mensaFieldDishTitle', 'Gericht / Menü *'))}</label>
                        <input type="text" id="mensa-form-title" placeholder="${escapeHtml(t('mensaFieldDishPlaceholder', 'z. B. Gemüse-Curry mit Basmatireis'))}">
                    </div>
                    <div>
                        <label for="mensa-form-allergens" class="campus-field-label">${escapeHtml(t('mensaFieldAllergens', 'Allergene (optional)'))}</label>
                        <input type="text" id="mensa-form-allergens" placeholder="z. B. A, G, L">
                    </div>
                </div>

                <label for="mensa-form-desc" class="campus-field-label">${escapeHtml(t('mensaFieldDesc', 'Beilagen / Details (optional)'))}</label>
                <input type="text" id="mensa-form-desc" placeholder="${escapeHtml(t('mensaFieldDescPlaceholder', 'z. B. mit frischem Koriander & Salat'))}">

                <div class="mensa-form-actions">
                    <button type="button" id="mensa-submit-btn" class="btn mensa-submit-btn">${escapeHtml(t('mensaPublishBtn', 'Speiseplan-Eintrag speichern 🍽️'))}</button>
                    <button type="button" id="mensa-cancel-create-btn" class="btn btn-secondary btn-sm">${escapeHtml(t('cancelBtn', 'Abbrechen'))}</button>
                </div>
            </div>

            <div class="mensa-controls-bar">
                <div class="mensa-date-row">
                    <button type="button" id="mensa-prev-day-btn" class="btn btn-secondary btn-sm" aria-label="${escapeHtml(t('mensaPrevDay', 'Vorheriger Tag'))}">‹</button>
                    <button type="button" id="mensa-today-btn" class="btn btn-secondary btn-sm">${escapeHtml(t('mensaTodayBtn', 'Heute'))}</button>
                    <button type="button" id="mensa-tomorrow-btn" class="btn btn-secondary btn-sm">${escapeHtml(t('mensaTomorrowBtn', 'Morgen'))}</button>
                    <input type="date" id="mensa-date-input" aria-label="${escapeHtml(t('mensaFieldDate', 'Datum wählen'))}" value="${escapeHtml(selectedDateIso)}">
                    <button type="button" id="mensa-next-day-btn" class="btn btn-secondary btn-sm" aria-label="${escapeHtml(t('mensaNextDay', 'Nächster Tag'))}">›</button>
                </div>

                <div class="mensa-filter-row">
                    <select id="mensa-uni-select" aria-label="${escapeHtml(t('mensaSelectUniLabel', 'Mensa / Hochschule wählen'))}">
                        <option value="all">🏛️ ${escapeHtml(t('mensaAllUnis', 'Alle Wiener Mensen'))}</option>
                        ${uniOptionsHtml}
                    </select>
                    <input type="search" id="mensa-search-input" aria-label="${escapeHtml(t('mensaSearchPlaceholder', 'Gericht oder Zutat suchen...'))}" placeholder="🔍 ${escapeHtml(t('mensaSearchPlaceholder', 'Gericht oder Zutat suchen...'))}">
                </div>

                <div id="mensa-location-banner" class="mensa-location-banner"></div>

                <div class="category-group mensa-diet-pills" id="mensa-diet-pills">
                    <button type="button" class="cat-pill active" data-mensa-diet="all">${escapeHtml(t('filterAll', 'Alle'))}</button>
                    <button type="button" class="cat-pill" data-mensa-diet="classic">🍖 ${escapeHtml(t('mensaDietClassic', 'Klassik'))}</button>
                    <button type="button" class="cat-pill" data-mensa-diet="veggie">🌱 ${escapeHtml(t('mensaDietVeggie', 'Vegetarisch'))}</button>
                    <button type="button" class="cat-pill" data-mensa-diet="vegan">🌿 ${escapeHtml(t('mensaDietVegan', 'Vegan'))}</button>
                    <button type="button" class="cat-pill" data-mensa-diet="soup">🍲 ${escapeHtml(t('mensaDietSoup', 'Suppe'))}</button>
                    <button type="button" class="cat-pill" data-mensa-diet="dessert">🍰 ${escapeHtml(t('mensaDietDessert', 'Dessert'))}</button>
                </div>
            </div>

            <div id="mensa-list-container" class="mensa-list-container" aria-live="polite">
                <p class="mensa-empty-state">${escapeHtml(t('mensaLoading', 'Lade Mensa-Speiseplan...'))}</p>
            </div>

            <div class="mensa-allergen-legend">
                <strong>${escapeHtml(t('mensaAllergenLegendTitle', 'Allergene:'))}</strong>
                <span>A Gluten • C Eier • D Fisch • F Soja • G Milch/Laktose • H Schalenfrüchte • L Sellerie • M Senf • N Sesam • O Sulfite</span>
            </div>
        </div>
    `;

    document.body.appendChild(modal);
    bindCampusMensaEvents(modal);
    return modal;
}

function syncCreateFormMensaName(uniKey) {
    const meta = getMensaMetaByUni(uniKey);
    const nameInput = document.getElementById('mensa-form-mensa-name');
    if (meta && nameInput) {
        nameInput.value = meta.mensaName;
    }
}

function bindCampusMensaEvents(modal) {
    if (mensaEventsBound) return;
    mensaEventsBound = true;

    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            closeCampusMensaModal();
        }
    });

    modal.querySelector('#mensa-close-btn')?.addEventListener('click', () => {
        closeCampusMensaModal();
    });

    modal.querySelector('#mensa-toggle-create-btn')?.addEventListener('click', () => {
        const panel = modal.querySelector('#mensa-create-form-panel');
        if (!panel) return;
        const willShow = panel.classList.contains('hidden');
        panel.classList.toggle('hidden', !willShow);
        if (willShow) {
            const formUni = modal.querySelector('#mensa-form-uni');
            const formDate = modal.querySelector('#mensa-form-date');
            if (formUni && selectedUniFilter !== 'all') {
                formUni.value = selectedUniFilter;
            }
            if (formUni) syncCreateFormMensaName(formUni.value);
            if (formDate) formDate.value = selectedDateIso;
            modal.querySelector('#mensa-form-title')?.focus();
        }
    });

    modal.querySelector('#mensa-cancel-create-btn')?.addEventListener('click', () => {
        modal.querySelector('#mensa-create-form-panel')?.classList.add('hidden');
    });

    modal.querySelector('#mensa-form-uni')?.addEventListener('change', (e) => {
        syncCreateFormMensaName(e.target?.value || 'Universität Wien');
    });

    modal.querySelector('#mensa-submit-btn')?.addEventListener('click', () => {
        submitMensaDish();
    });

    modal.querySelector('#mensa-prev-day-btn')?.addEventListener('click', () => {
        setSelectedMensaDate(shiftIsoDate(selectedDateIso, -1));
    });

    modal.querySelector('#mensa-next-day-btn')?.addEventListener('click', () => {
        setSelectedMensaDate(shiftIsoDate(selectedDateIso, 1));
    });

    modal.querySelector('#mensa-today-btn')?.addEventListener('click', () => {
        setSelectedMensaDate(getLocalDateIso(new Date()));
    });

    modal.querySelector('#mensa-tomorrow-btn')?.addEventListener('click', () => {
        setSelectedMensaDate(shiftIsoDate(getLocalDateIso(new Date()), 1));
    });

    modal.querySelector('#mensa-date-input')?.addEventListener('change', (e) => {
        if (e.target?.value) {
            setSelectedMensaDate(e.target.value);
        }
    });

    modal.querySelector('#mensa-uni-select')?.addEventListener('change', (e) => {
        selectedUniFilter = e.target?.value || 'all';
        renderMensaLocationBanner();
        renderCampusMensaList(!isDeviceOnline());
    });

    modal.querySelector('#mensa-search-input')?.addEventListener('input', (e) => {
        searchQuery = String(e.target?.value || '').trim().toLowerCase();
        renderCampusMensaList(!isDeviceOnline());
    });

    modal.querySelectorAll('[data-mensa-diet]').forEach((pill) => {
        pill.addEventListener('click', () => {
            selectedDietFilter = pill.getAttribute('data-mensa-diet') || 'all';
            modal.querySelectorAll('[data-mensa-diet]').forEach((p) => {
                p.classList.toggle('active', p.getAttribute('data-mensa-diet') === selectedDietFilter);
            });
            renderCampusMensaList(!isDeviceOnline());
        });
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const m = document.getElementById('campus-mensa-modal');
        if (m && !m.classList.contains('hidden')) {
            closeCampusMensaModal();
        }
    });
}

function setSelectedMensaDate(isoStr) {
    selectedDateIso = isoStr || getLocalDateIso(new Date());
    const dateInput = document.getElementById('mensa-date-input');
    if (dateInput) dateInput.value = selectedDateIso;
    loadCampusMensaMenus(true);
}

function renderMensaLocationBanner() {
    const banner = document.getElementById('mensa-location-banner');
    if (!banner) return;

    const readableDate = formatReadableDate(selectedDateIso);
    if (selectedUniFilter === 'all') {
        banner.innerHTML = `
            <span>📅 <strong>${escapeHtml(readableDate)}</strong> • 🏛️ ${escapeHtml(t('mensaAllLocationsInfo', '6 Wiener Hochschul-Mensen • Meist Mo–Fr 11:00–14:30 Uhr'))}</span>
        `;
        return;
    }

    const meta = getMensaMetaByUni(selectedUniFilter);
    if (!meta) {
        banner.innerHTML = `<span>📅 <strong>${escapeHtml(readableDate)}</strong></span>`;
        return;
    }

    banner.innerHTML = `
        <span>🍽️ <strong>${escapeHtml(meta.mensaName)}</strong> (${escapeHtml(meta.uniLabel)})</span>
        <span>📍 ${escapeHtml(meta.address)} • 🕒 ${escapeHtml(meta.hours)} • 📅 ${escapeHtml(readableDate)}</span>
    `;
}

export async function openCampusMensaModal() {
    previousFocusMensa = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Eigene Uni aus dem Profil vorselektieren, sofern vorhanden
    const profileUni = document.getElementById('profile-university')?.value;
    if (profileUni && getMensaMetaByUni(profileUni) && selectedUniFilter === 'all') {
        selectedUniFilter = profileUni;
    }

    const modal = ensureCampusMensaModal();
    const uniSelect = modal.querySelector('#mensa-uni-select');
    if (uniSelect) uniSelect.value = selectedUniFilter;
    const dateInput = modal.querySelector('#mensa-date-input');
    if (dateInput) dateInput.value = selectedDateIso;

    renderMensaLocationBanner();
    modal.classList.remove('hidden');

    const closeBtn = modal.querySelector('#mensa-close-btn');
    if (closeBtn instanceof HTMLElement) {
        requestAnimationFrame(() => closeBtn.focus());
    }

    await loadCampusMensaMenus(true);
}

export function closeCampusMensaModal() {
    const modal = document.getElementById('campus-mensa-modal');
    if (modal) modal.classList.add('hidden');
    if (previousFocusMensa && previousFocusMensa.isConnected) {
        previousFocusMensa.focus();
    }
    previousFocusMensa = null;
}

export async function loadCampusMensaMenus(forceRefresh = false) {
    const container = document.getElementById('mensa-list-container');
    if (!container) return;

    myVotedIds = readCachedVotes();
    renderMensaLocationBanner();

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        dbMenus = readCachedMenus();
        renderCampusMensaList(true);
        return;
    }

    if (forceRefresh && dbMenus.length === 0) {
        container.innerHTML = `<p class="mensa-empty-state">${escapeHtml(t('mensaLoading', 'Lade Mensa-Speiseplan...'))}</p>`;
    }

    try {
        const { data: menus, error } = await _supabase
            .from('mensa_menus')
            .select('*')
            .eq('menu_date', selectedDateIso)
            .order('is_official', { ascending: false })
            .order('created_at', { ascending: false });

        if (error) throw error;

        renderOfflineBanner(false);
        dbMenus = Array.isArray(menus) ? menus : [];

        // Cache aktualisieren (behalte letzte Tage + aktuellen Tag)
        const existingCache = readCachedMenus().filter((m) => m.menu_date !== selectedDateIso);
        writeCachedMenus([...dbMenus, ...existingCache]);

        voteCountsMap = new Map();
        const menuIds = dbMenus.map((m) => m.id).filter(Boolean);
        if (menuIds.length > 0) {
            const { data: votes } = await safeAsyncAction(
                () => _supabase
                    .from('mensa_menu_votes')
                    .select('menu_id, user_email')
                    .in('menu_id', menuIds),
                { silent: true }
            );

            if (Array.isArray(votes)) {
                const myEmail = (state.currentUserEmail || '').trim().toLowerCase();
                const nextMyVotes = new Set();
                votes.forEach((v) => {
                    voteCountsMap.set(v.menu_id, (voteCountsMap.get(v.menu_id) || 0) + 1);
                    if (myEmail && String(v.user_email || '').trim().toLowerCase() === myEmail) {
                        nextMyVotes.add(v.menu_id);
                    }
                });
                myVotedIds = nextMyVotes;
                writeCachedVotes(myVotedIds);
            }
        }

        const authors = dbMenus.map((m) => m.author_email).filter(Boolean);
        if (authors.length > 0) {
            await prefetchStaffBadges(authors);
        }

        renderCampusMensaList(false);
    } catch (err) {
        console.error('Fehler beim Laden des Mensa-Speiseplans:', err);
        const offline = isNetworkError(err);
        if (offline) {
            renderOfflineBanner(true);
        }
        dbMenus = readCachedMenus();
        renderCampusMensaList(offline);
    }
}

function renderCampusMensaList(isOfflineFallback = false) {
    const container = document.getElementById('mensa-list-container');
    if (!container) return;

    container.innerHTML = '';

    if (isOfflineFallback) {
        const offlineNotice = document.createElement('div');
        offlineNotice.className = 'offline-fallback-box';
        offlineNotice.style.margin = '0 0 8px 0';
        offlineNotice.innerHTML = `
            <div class="offline-fallback-title">📡 ${escapeHtml(t('mensaOfflineTitle', 'Offline-Speiseplan (Cache / Basisplan)'))}</div>
            <div class="offline-fallback-desc">${escapeHtml(t('mensaOfflineDesc', 'Live-Änderungen und Bewertungen werden wieder synchronisiert, sobald eine Verbindung besteht.'))}</div>
            <button type="button" onclick="window.loadCampusMensaMenus(true)" class="btn btn-secondary btn-sm">${escapeHtml(t('mensaReconnectBtn', 'Neu verbinden 🔄'))}</button>
        `;
        container.appendChild(offlineNotice);
    }

    // Live-Einträge für das gewählte Datum
    const liveDishes = dbMenus.filter((item) => item.menu_date === selectedDateIso);

    // Prüfen, für welche Unis es bereits Live-Einträge gibt; für übrige den Basis-Wochenplan ergänzen
    const unisWithLive = new Set(liveDishes.map((d) => d.university));
    let combined = [...liveDishes];

    if (selectedUniFilter === 'all') {
        const missingFallback = buildFallbackDishesForSelection(selectedDateIso, 'all')
            .filter((fb) => !unisWithLive.has(fb.university));
        combined = [...liveDishes, ...missingFallback];
    } else if (!unisWithLive.has(selectedUniFilter)) {
        combined = [...liveDishes, ...buildFallbackDishesForSelection(selectedDateIso, selectedUniFilter)];
    }

    const filtered = combined.filter((item) => {
        if (selectedUniFilter !== 'all' && item.university !== selectedUniFilter) {
            return false;
        }
        if (selectedDietFilter !== 'all' && item.diet_type !== selectedDietFilter) {
            return false;
        }
        if (searchQuery) {
            const haystack = [
                item.dish_title,
                item.dish_description,
                item.mensa_name,
                item.university,
                item.allergens
            ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();
            if (!haystack.includes(searchQuery)) return false;
        }
        return true;
    });

    if (filtered.length === 0) {
        const emptyEl = document.createElement('p');
        emptyEl.className = 'mensa-empty-state';
        emptyEl.textContent = t('mensaEmptyFiltered', 'Keine passenden Gerichte für diesen Filter gefunden.');
        container.appendChild(emptyEl);
        return;
    }

    const myEmail = (state.currentUserEmail || '').trim().toLowerCase();
    const isAdmin = isCurrentUserAdmin();

    // Hinweis, wenn nur Basisplan angezeigt wird
    const hasOnlyFallback = filtered.every((d) => d.isFallback);
    if (hasOnlyFallback) {
        const infoBanner = document.createElement('div');
        infoBanner.className = 'mensa-basis-notice';
        const isWeekend = filtered[0]?.isWeekendPreview;
        infoBanner.innerHTML = isWeekend
            ? `🗓️ ${escapeHtml(t('mensaWeekendNotice', 'Hinweis: Viele Mensen haben am Wochenende geschlossen. Gezeigt wird die Vorschau auf den regulären Wochenplan – trage gern Sonderöffnungen über „+ Menü melden“ ein!'))}`
            : `📋 ${escapeHtml(t('mensaBasisPlanNotice', 'Campus-Basisplan: Für dieses Datum wurden noch keine tagesaktuellen Mensa-Meldungen eingetragen. Du stehst gerade in der Mensa? Teile das heutige Menü über „+ Menü melden“!'))}`;
        container.appendChild(infoBanner);
    }

    filtered.forEach((dish) => {
        const dietMeta = getDietMeta(dish.diet_type);
        const uniMeta = getMensaMetaByUni(dish.university);
        const uniDisplay = uniMeta ? uniMeta.uniLabel : dish.university;
        const isMine = !dish.isFallback && myEmail && String(dish.author_email || '').toLowerCase() === myEmail;
        const canDelete = !dish.isFallback && (isMine || isAdmin);
        const voteCount = voteCountsMap.get(dish.id) || 0;
        const hasVoted = myVotedIds.has(dish.id);
        const staffBadgeHtml = !dish.isFallback && dish.author_email
            ? renderStaffBadgeHtml(dish.author_email, { compact: true, clickable: true })
            : '';

        const card = document.createElement('article');
        card.className = `mensa-dish-card ${dish.isFallback ? 'is-fallback' : 'is-live'}`;
        card.innerHTML = `
            <div class="mensa-dish-top">
                <div class="mensa-dish-badges">
                    <span class="mensa-diet-badge ${dietMeta.cls}">${dietMeta.icon} ${escapeHtml(dietMeta.label)}</span>
                    <span class="campus-badge">🏛️ ${escapeHtml(uniDisplay)}</span>
                    ${dish.is_official
                        ? `<span class="campus-badge success">✅ ${escapeHtml(t('mensaOfficialTag', 'Offiziell'))}</span>`
                        : dish.isFallback
                            ? `<span class="campus-badge">📋 ${escapeHtml(t('mensaBasisTag', 'Basisplan'))}</span>`
                            : `<span class="campus-badge accent">✨ ${escapeHtml(t('mensaCommunityTag', 'Campus-Update'))}</span>`}
                </div>
                ${dish.price_student ? `<span class="mensa-price-pill">${escapeHtml(dish.price_student)}</span>` : ''}
            </div>

            <h4 class="mensa-dish-title">${escapeHtml(dish.dish_title)}</h4>
            <div class="mensa-dish-place">🍽️ ${escapeHtml(dish.mensa_name || uniMeta?.mensaName || 'Mensa')}</div>
            ${dish.dish_description ? `<p class="mensa-dish-desc">${escapeHtml(dish.dish_description)}</p>` : ''}

            <div class="mensa-dish-footer">
                <div class="mensa-dish-meta">
                    ${dish.allergens ? `<span class="mensa-allergen-chip">⚠️ ${escapeHtml(dish.allergens)}</span>` : ''}
                    ${!dish.isFallback && dish.author_email ? `<span class="mensa-author-name">👤 ${escapeHtml(dish.author_email.split('@')[0])}</span>` : ''}
                    ${staffBadgeHtml}
                </div>

                <div class="mensa-dish-actions">
                    ${!dish.isFallback ? `
                        <button type="button" class="mensa-vote-btn ${hasVoted ? 'is-voted' : ''}" data-vote-dish="${escapeHtml(dish.id)}" aria-pressed="${hasVoted}">
                            👍 ${escapeHtml(t('mensaTastyBtn', 'Schmeckt'))} (${voteCount})
                        </button>
                    ` : ''}
                    ${canDelete ? `
                        <button type="button" class="btn btn-sm danger" data-delete-dish="${escapeHtml(dish.id)}" aria-label="${escapeHtml(t('mensaDeleteBtn', 'Eintrag löschen'))}">🗑️</button>
                    ` : ''}
                </div>
            </div>
        `;

        card.querySelector('[data-vote-dish]')?.addEventListener('click', () => {
            toggleMensaDishVote(dish.id);
        });

        card.querySelector('[data-delete-dish]')?.addEventListener('click', () => {
            deleteMensaDish(dish.id);
        });

        container.appendChild(card);
    });
}

async function submitMensaDish() {
    if (!state.currentUserEmail) {
        alert(t('mensaLoginRequired', 'Bitte logge dich ein, um ein Mensa-Gericht einzutragen.'));
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(t('mensaOfflinePublishError', 'Du bist aktuell offline. Einträge können nur mit Internetverbindung gespeichert werden.'));
        return;
    }

    const university = document.getElementById('mensa-form-uni')?.value || 'Universität Wien';
    const mensaName = document.getElementById('mensa-form-mensa-name')?.value.trim() || '';
    const menuDate = document.getElementById('mensa-form-date')?.value || selectedDateIso;
    const dietType = document.getElementById('mensa-form-diet')?.value || 'classic';
    const priceStudent = document.getElementById('mensa-form-price')?.value.trim() || '';
    const dishTitle = document.getElementById('mensa-form-title')?.value.trim() || '';
    const allergens = document.getElementById('mensa-form-allergens')?.value.trim() || '';
    const dishDesc = document.getElementById('mensa-form-desc')?.value.trim() || '';

    if (!mensaName || !menuDate || !dishTitle) {
        alert(t('mensaMissingFields', 'Bitte fülle alle Pflichtfelder (*) aus (Mensa-Standort, Datum und Gericht).'));
        return;
    }

    if (!validateInputOrAlert(`${mensaName} ${dishTitle} ${dishDesc} ${allergens}`)) {
        return;
    }

    const staffMeta = getStaffMetaForEmail(state.currentUserEmail);
    const isOfficial = isCurrentUserAdmin() || Boolean(staffMeta?.is_staff_verified);

    const submitBtn = document.getElementById('mensa-submit-btn');
    if (submitBtn) submitBtn.disabled = true;

    try {
        const { error } = await _supabase.from('mensa_menus').insert([{
            id: crypto.randomUUID(),
            university,
            mensa_name: mensaName,
            menu_date: menuDate,
            dish_title: dishTitle,
            dish_description: dishDesc || null,
            diet_type: dietType,
            price_student: priceStudent || null,
            allergens: allergens || null,
            author_email: state.currentUserEmail,
            is_official: isOfficial,
            created_at: new Date().toISOString()
        }]);

        if (error) throw error;

        ['mensa-form-title', 'mensa-form-price', 'mensa-form-allergens', 'mensa-form-desc'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });

        document.getElementById('mensa-create-form-panel')?.classList.add('hidden');
        selectedDateIso = menuDate;
        const dateInput = document.getElementById('mensa-date-input');
        if (dateInput) dateInput.value = menuDate;

        alert(t('mensaPublishSuccess', 'Mensa-Gericht erfolgreich eingetragen! Mahlzeit 🍽️'));
        await loadCampusMensaMenus(true);
    } catch (err) {
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
            alert(t('mensaOfflinePublishError', 'Netzwerkverlust beim Speichern. Bitte prüfe deine Verbindung.'));
        } else {
            alert('Fehler beim Speichern: ' + (err.message || 'Unbekannter Fehler'));
        }
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

async function toggleMensaDishVote(menuId) {
    if (!state.currentUserEmail) {
        alert(t('mensaVoteLoginRequired', 'Bitte logge dich ein, um Gerichte zu bewerten.'));
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(t('mensaOfflineActionError', 'Bewertungen erfordern eine Internetverbindung.'));
        return;
    }

    const willVote = !myVotedIds.has(menuId);
    const currentCount = voteCountsMap.get(menuId) || 0;

    if (willVote) {
        myVotedIds.add(menuId);
        voteCountsMap.set(menuId, currentCount + 1);
    } else {
        myVotedIds.delete(menuId);
        voteCountsMap.set(menuId, Math.max(0, currentCount - 1));
    }
    writeCachedVotes(myVotedIds);
    renderCampusMensaList(false);

    try {
        if (willVote) {
            await _supabase.from('mensa_menu_votes').insert([{
                id: crypto.randomUUID(),
                menu_id: menuId,
                user_email: state.currentUserEmail
            }]);
        } else {
            await _supabase
                .from('mensa_menu_votes')
                .delete()
                .eq('menu_id', menuId)
                .eq('user_email', state.currentUserEmail);
        }
    } catch (err) {
        console.warn('Mensa-Vote Sync Hinweis:', err);
    }
}

async function deleteMensaDish(menuId) {
    if (!confirm(t('mensaDeleteConfirm', 'Möchtest du diesen Speiseplan-Eintrag wirklich löschen?'))) {
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(t('mensaOfflineActionError', 'Diese Aktion erfordert eine Internetverbindung.'));
        return;
    }

    const { error } = await safeAsyncAction(
        () => _supabase.from('mensa_menus').delete().eq('id', menuId),
        { errorPrefix: 'Eintrag konnte nicht gelöscht werden' }
    );

    if (!error) {
        await loadCampusMensaMenus(true);
    }
}

window.openCampusMensaModal = openCampusMensaModal;
window.closeCampusMensaModal = closeCampusMensaModal;
window.loadCampusMensaMenus = loadCampusMensaMenus;