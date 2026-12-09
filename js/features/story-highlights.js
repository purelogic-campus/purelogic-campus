// js/features/story-highlights.js - Story-Highlight-Funktion für eigenes & öffentliches Profil (Punkt 34)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { translations } from '../i18n.js';

const HIGHLIGHTS_CACHE_PREFIX = 'pure_logic_story_highlights_v1_';
const CAMPUS_MEDIA_BUCKET = 'campus_media';
const IMAGE_SLIDE_DURATION_MS = 5000;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_TITLE_LENGTH = 32;

const highlightsStore = new Map();
let myUserPostsCache = [];

let builderState = {
    mode: 'create',
    editingHighlightId: null,
    title: '',
    coverUrl: '',
    items: [], // { tempId, id?, media_url, media_type, caption, source_post_id?, file? }
    isSaving: false,
    lastFocused: null
};

let viewerState = {
    highlights: [],
    highlightIndex: 0,
    slideIndex: 0,
    isPaused: false,
    timerId: null,
    progressElapsedMs: 0,
    lastTickAt: 0,
    ownerEmail: '',
    lastFocused: null
};

function getCurrentLangCode() {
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

function t(key, fallback) {
    const lang = getCurrentLangCode();
    const dict = translations[lang] || translations.de || {};
    return dict[key] || (translations.de && translations.de[key]) || fallback || key;
}

function isDeviceOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/'/g, '&#39;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function formatCaptionWithHashtags(text) {
    if (!text) return '';
    const safe = escapeHtml(text);
    return safe.replace(/#([a-zA-Z0-9_äöüÄÖÜß]+)/g, (_m, tag) => {
        const cleanTag = `#${tag}`;
        return `<button type="button" class="story-viewer-hashtag" data-hashtag="${escapeAttr(cleanTag)}">${escapeHtml(cleanTag)}</button>`;
    });
}

function getCacheKey(email) {
    return `${HIGHLIGHTS_CACHE_PREFIX}${normalizeEmail(email)}`;
}

function readCachedHighlights(email) {
    try {
        const raw = localStorage.getItem(getCacheKey(email));
        const parsed = raw ? JSON.parse(raw) : null;
        return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
        return [];
    }
}

function writeCachedHighlights(email, highlights) {
    try {
        if (!email || !Array.isArray(highlights)) return;
        localStorage.setItem(getCacheKey(email), JSON.stringify(highlights.slice(0, 30)));
    } catch (_e) {}
}

function resizeImageForHighlight(file, maxDimension = 1080) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                let width = img.width;
                let height = img.height;
                if (width > maxDimension || height > maxDimension) {
                    if (width > height) {
                        height = Math.round((height * maxDimension) / width);
                        width = maxDimension;
                    } else {
                        width = Math.round((width * maxDimension) / height);
                        height = maxDimension;
                    }
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    resolve(file);
                    return;
                }
                ctx.drawImage(img, 0, 0, width, height);
                canvas.toBlob(
                    (blob) => {
                        if (blob) {
                            resolve(new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', {
                                type: 'image/jpeg',
                                lastModified: Date.now()
                            }));
                        } else {
                            resolve(file);
                        }
                    },
                    'image/jpeg',
                    0.88
                );
            };
            img.onerror = () => reject(new Error('Bild konnte nicht geladen werden.'));
            img.src = String(e.target?.result || '');
        };
        reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
        reader.readAsDataURL(file);
    });
}

function getTargetSectionElement(context = 'own') {
    if (context === 'public') {
        const existing = document.getElementById('pub-profile-highlights-section');
        if (existing) return existing;

        const modalBox = document.querySelector('#public-profile-modal .container-box');
        if (!modalBox) return null;

        const postsGrid = document.getElementById('pub-profile-posts-grid');
        const section = document.createElement('section');
        section.id = 'pub-profile-highlights-section';
        section.className = 'story-highlights-section';
        section.setAttribute('aria-label', t('highlightsSectionTitle', 'Story-Highlights'));

        if (postsGrid && postsGrid.parentElement && postsGrid.parentElement.parentElement === modalBox) {
            modalBox.insertBefore(section, postsGrid.parentElement);
        } else {
            modalBox.appendChild(section);
        }
        return section;
    }

    const existingOwn = document.getElementById('my-profile-highlights-section');
    if (existingOwn) return existingOwn;

    const profileScrollContainer = document.querySelector('#tab-profile > div');
    if (!profileScrollContainer) return null;

    const headerCard = profileScrollContainer.querySelector('.profile-header-card');
    const section = document.createElement('section');
    section.id = 'my-profile-highlights-section';
    section.className = 'story-highlights-section container-box';
    section.setAttribute('aria-label', t('highlightsSectionTitle', 'Story-Highlights'));

    if (headerCard && headerCard.nextSibling) {
        profileScrollContainer.insertBefore(section, headerCard.nextSibling);
    } else if (headerCard) {
        profileScrollContainer.appendChild(section);
    } else {
        profileScrollContainer.prepend(section);
    }
    return section;
}

async function fetchHighlightsForUser(ownerEmail) {
    const emailNorm = normalizeEmail(ownerEmail);
    if (!emailNorm) return [];

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        const cached = readCachedHighlights(emailNorm);
        highlightsStore.set(emailNorm, cached);
        return cached;
    }

    try {
        const { data: highlightsRows, error: hErr } = await _supabase
            .from('story_highlights')
            .select('id, owner_email, title, cover_url, sort_order, created_at, updated_at')
            .ilike('owner_email', emailNorm)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: false });

        if (hErr) throw hErr;

        const rows = Array.isArray(highlightsRows) ? highlightsRows : [];
        if (rows.length === 0) {
            highlightsStore.set(emailNorm, []);
            writeCachedHighlights(emailNorm, []);
            return [];
        }

        const highlightIds = rows.map((r) => r.id);
        const { data: itemsRows, error: iErr } = await _supabase
            .from('story_highlight_items')
            .select('id, highlight_id, owner_email, media_url, media_type, caption, source_post_id, sort_order, created_at')
            .in('highlight_id', highlightIds)
            .order('sort_order', { ascending: true })
            .order('created_at', { ascending: true });

        if (iErr) throw iErr;

        const itemsByHighlight = new Map();
        (itemsRows || []).forEach((item) => {
            if (!itemsByHighlight.has(item.highlight_id)) {
                itemsByHighlight.set(item.highlight_id, []);
            }
            itemsByHighlight.get(item.highlight_id).push(item);
        });

        const combined = rows.map((row) => {
            const items = itemsByHighlight.get(row.id) || [];
            const fallbackCover = items[0]?.media_url || '';
            return {
                ...row,
                cover_url: row.cover_url || fallbackCover,
                items
            };
        });

        highlightsStore.set(emailNorm, combined);
        writeCachedHighlights(emailNorm, combined);
        return combined;
    } catch (err) {
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
        }
        console.warn('Story-Highlights konnten nicht geladen werden:', err);
        const cached = readCachedHighlights(emailNorm);
        highlightsStore.set(emailNorm, cached);
        return cached;
    }
}

function renderHighlightsRail(container, ownerEmail, highlights, options = {}) {
    if (!container) return;

    const emailNorm = normalizeEmail(ownerEmail);
    const currentEmailNorm = normalizeEmail(state.currentUserEmail);
    const isOwner = Boolean(currentEmailNorm && emailNorm && currentEmailNorm === emailNorm);
    const { isPublicModal = false } = options;

    const visibleHighlights = isOwner
        ? highlights
        : highlights.filter((h) => Array.isArray(h.items) && h.items.length > 0);

    if (!isOwner && visibleHighlights.length === 0) {
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
    }

    container.classList.remove('hidden');

    const titleText = t('highlightsSectionTitle', 'Story-Highlights');
    const newLabel = t('highlightsNewBtn', 'Neu');
    const emptyHint = isOwner
        ? t('highlightsEmptyOwn', 'Sammle deine besten Campus-Momente als Highlights im Profil.')
        : '';

    const circlesHtml = visibleHighlights.map((hl, idx) => {
        const items = Array.isArray(hl.items) ? hl.items : [];
        const firstVideo = items.find((it) => it.media_type === 'video' && it.media_url === hl.cover_url);
        const coverUrl = hl.cover_url || items[0]?.media_url || '';
        const safeTitle = escapeHtml(hl.title || 'Highlight');
        const safeId = escapeAttr(hl.id);
        const countBadge = items.length;

        let thumbHtml = '';
        if (coverUrl && firstVideo) {
            thumbHtml = `<video src="${escapeAttr(coverUrl)}" muted playsinline preload="metadata" class="story-highlight-thumb"></video>`;
        } else if (coverUrl) {
            thumbHtml = `<img src="${escapeAttr(coverUrl)}" alt="${escapeAttr(hl.title || 'Highlight')}" class="story-highlight-thumb" loading="lazy">`;
        } else {
            thumbHtml = `<span class="story-highlight-placeholder" aria-hidden="true">✨</span>`;
        }

        return `
            <div class="story-highlight-item">
                <div class="story-highlight-circle-wrap">
                    <button
                        type="button"
                        class="story-highlight-ring"
                        data-open-highlight-id="${safeId}"
                        data-highlight-owner="${escapeAttr(emailNorm)}"
                        aria-label="${escapeAttr(`${hl.title || 'Highlight'} (${countBadge})`)}">
                        <span class="story-highlight-inner">
                            ${thumbHtml}
                        </span>
                    </button>
                    ${isOwner ? `
                        <button
                            type="button"
                            class="story-highlight-edit-chip"
                            data-edit-highlight-id="${safeId}"
                            title="${escapeAttr(t('highlightsEditBtn', 'Highlight bearbeiten'))}"
                            aria-label="${escapeAttr(t('highlightsEditBtn', 'Highlight bearbeiten') + ': ' + (hl.title || ''))}">
                            ✎
                        </button>
                    ` : ''}
                </div>
                <span class="story-highlight-label" title="${escapeAttr(hl.title || '')}">${safeTitle}</span>
                <span class="story-highlight-count">${countBadge} ${countBadge === 1 ? 'Story' : 'Stories'}</span>
            </div>
        `;
    }).join('');

    const addButtonHtml = isOwner ? `
        <div class="story-highlight-item">
            <button
                type="button"
                class="story-highlight-add-btn"
                data-create-highlight="1"
                aria-label="${escapeAttr(t('highlightsCreateTitle', 'Neues Story-Highlight erstellen'))}">
                <span class="story-highlight-add-plus" aria-hidden="true">+</span>
            </button>
            <span class="story-highlight-label">${escapeHtml(newLabel)}</span>
            <span class="story-highlight-count">&nbsp;</span>
        </div>
    ` : '';

    container.innerHTML = `
        <div class="story-highlights-header">
            <h4 class="story-highlights-title">✨ ${escapeHtml(titleText)}</h4>
            ${isOwner ? `
                <button
                    type="button"
                    class="btn btn-secondary btn-sm story-highlights-manage-btn"
                    data-create-highlight="1">
                    + ${escapeHtml(t('highlightsAddShort', 'Highlight'))}
                </button>
            ` : ''}
        </div>
        <div class="story-highlights-rail" role="list" aria-label="${escapeAttr(titleText)}">
            ${addButtonHtml}
            ${circlesHtml}
        </div>
        ${visibleHighlights.length === 0 && emptyHint ? `<p class="story-highlights-empty">${escapeHtml(emptyHint)}</p>` : ''}
    `;

    if (isPublicModal) {
        container.classList.add('story-highlights-in-modal');
    }

    container.querySelectorAll('[data-create-highlight="1"]').forEach((btn) => {
        btn.addEventListener('click', () => {
            openHighlightBuilderModal(null);
        });
    });

    container.querySelectorAll('[data-open-highlight-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const hlId = btn.getAttribute('data-open-highlight-id');
            const owner = btn.getAttribute('data-highlight-owner') || emailNorm;
            openStoryHighlightViewer(owner, hlId);
        });
    });

    container.querySelectorAll('[data-edit-highlight-id]').forEach((btn) => {
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            const hlId = btn.getAttribute('data-edit-highlight-id');
            openHighlightBuilderModal(hlId);
        });
    });
}

export async function loadMyStoryHighlights() {
    if (!state.currentUserEmail) return [];
    const section = getTargetSectionElement('own');
    const highlights = await fetchHighlightsForUser(state.currentUserEmail);
    if (section) {
        renderHighlightsRail(section, state.currentUserEmail, highlights, { isPublicModal: false });
    }
    return highlights;
}

export async function loadPublicStoryHighlights(targetEmail) {
    if (!targetEmail) return [];
    const section = getTargetSectionElement('public');
    const highlights = await fetchHighlightsForUser(targetEmail);
    if (section) {
        renderHighlightsRail(section, targetEmail, highlights, { isPublicModal: true });
    }
    return highlights;
}

/* ============================================================================
 * Highlight-Builder Modal (Erstellen / Bearbeiten / Löschen)
 * ========================================================================== */

function ensureBuilderModal() {
    let modal = document.getElementById('story-highlight-builder-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'story-highlight-builder-modal';
    modal.className = 'hidden modal-backdrop story-highlight-builder-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'story-highlight-builder-title');

    modal.innerHTML = `
        <div class="modal-panel story-highlight-builder-panel">
            <div class="story-highlight-builder-head">
                <h3 id="story-highlight-builder-title">✨ Story-Highlight</h3>
                <button type="button" id="story-highlight-builder-close" class="story-highlight-close-btn" aria-label="Schließen">✕</button>
            </div>
            <div id="story-highlight-builder-body" class="story-highlight-builder-body"></div>
        </div>
    `;

    document.body.appendChild(modal);

    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            closeHighlightBuilderModal();
        }
    });

    const closeBtn = modal.querySelector('#story-highlight-builder-close');
    if (closeBtn) {
        closeBtn.addEventListener('click', () => closeHighlightBuilderModal());
    }

    return modal;
}

async function fetchMyPostsForHighlightPicker() {
    if (!state.currentUserEmail || !isDeviceOnline()) return myUserPostsCache;
    try {
        const { data, error } = await _supabase
            .from('media_posts')
            .select('id, caption, media_url, media_type, created_at')
            .ilike('author_email', normalizeEmail(state.currentUserEmail))
            .order('created_at', { ascending: false })
            .limit(24);

        if (!error && Array.isArray(data)) {
            myUserPostsCache = data;
        }
    } catch (_err) {}
    return myUserPostsCache;
}

function renderBuilderBody() {
    const body = document.getElementById('story-highlight-builder-body');
    const titleHeader = document.getElementById('story-highlight-builder-title');
    if (!body) return;

    const isEdit = builderState.mode === 'edit' && Boolean(builderState.editingHighlightId);
    if (titleHeader) {
        titleHeader.textContent = isEdit
            ? `✏️ ${t('highlightsEditTitle', 'Story-Highlight bearbeiten')}`
            : `✨ ${t('highlightsCreateTitle', 'Neues Story-Highlight erstellen')}`;
    }

    const selectedPostIds = new Set(
        builderState.items
            .map((it) => it.source_post_id)
            .filter(Boolean)
    );

    const itemsPreviewHtml = builderState.items.length === 0
        ? `<p class="story-builder-hint">${escapeHtml(t('highlightsNoSlidesYet', 'Noch keine Stories hinzugefügt. Lade Fotos/Videos hoch oder wähle deine Campus-Beiträge aus.'))}</p>`
        : `
            <div class="story-builder-slides-list">
                ${builderState.items.map((item, index) => {
                    const isCover = builderState.coverUrl
                        ? builderState.coverUrl === item.media_url
                        : index === 0;
                    const mediaTag = item.media_type === 'video'
                        ? `<video src="${escapeAttr(item.media_url)}" muted playsinline class="story-builder-slide-thumb"></video>`
                        : `<img src="${escapeAttr(item.media_url)}" alt="Slide ${index + 1}" class="story-builder-slide-thumb">`;

                    return `
                        <div class="story-builder-slide-card" data-temp-id="${escapeAttr(item.tempId)}">
                            ${mediaTag}
                            <div class="story-builder-slide-meta">
                                <input
                                    type="text"
                                    class="story-builder-caption-input"
                                    data-caption-temp-id="${escapeAttr(item.tempId)}"
                                    value="${escapeAttr(item.caption || '')}"
                                    maxlength="140"
                                    placeholder="${escapeAttr(t('highlightsSlideCaptionPlaceholder', 'Kurze Beschreibung / #hashtag (optional)'))}"
                                    aria-label="${escapeAttr(`Beschreibung für Story ${index + 1}`)}">
                                <div class="story-builder-slide-actions">
                                    <button
                                        type="button"
                                        class="btn btn-secondary btn-sm story-cover-pick-btn ${isCover ? 'is-cover' : ''}"
                                        data-set-cover-temp-id="${escapeAttr(item.tempId)}">
                                        ${isCover ? '⭐ Cover' : t('highlightsSetCover', 'Als Cover')}
                                    </button>
                                    <button
                                        type="button"
                                        class="btn btn-secondary btn-sm danger"
                                        data-remove-temp-id="${escapeAttr(item.tempId)}"
                                        aria-label="${escapeAttr(t('highlightsRemoveSlide', 'Story entfernen'))}">
                                        🗑️
                                    </button>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        `;

    const postPickerHtml = myUserPostsCache.length === 0
        ? `<p class="story-builder-hint">${escapeHtml(t('highlightsNoPostsAvailable', 'Noch keine eigenen Campus-Beiträge vorhanden.'))}</p>`
        : `
            <div class="story-builder-posts-grid">
                ${myUserPostsCache.map((post) => {
                    const active = selectedPostIds.has(post.id);
                    const thumb = post.media_type === 'video'
                        ? `<video src="${escapeAttr(post.media_url)}" muted playsinline preload="metadata" class="story-builder-post-thumb"></video>`
                        : `<img src="${escapeAttr(post.media_url)}" alt="${escapeAttr(post.caption || 'Beitrag')}" class="story-builder-post-thumb" loading="lazy">`;

                    return `
                        <button
                            type="button"
                            class="story-builder-post-tile ${active ? 'is-selected' : ''}"
                            data-toggle-post-id="${escapeAttr(post.id)}"
                            aria-pressed="${active ? 'true' : 'false'}"
                            title="${escapeAttr(post.caption || 'Beitrag auswählen')}">
                            ${thumb}
                            <span class="story-builder-post-check">${active ? '✓' : '+'}</span>
                        </button>
                    `;
                }).join('')}
            </div>
        `;

    body.innerHTML = `
        <div class="story-builder-section">
            <label for="story-highlight-title-input" class="campus-field-label">${escapeHtml(t('highlightsNameLabel', 'Name des Highlights *'))}</label>
            <input
                type="text"
                id="story-highlight-title-input"
                maxlength="${MAX_TITLE_LENGTH}"
                value="${escapeAttr(builderState.title)}"
                placeholder="${escapeAttr(t('highlightsNamePlaceholder', 'z. B. Uni-Alltag, Wien Vibes, Klausuren'))}">
        </div>

        <div class="story-builder-section">
            <label for="story-highlight-file-input" class="campus-field-label">${escapeHtml(t('highlightsUploadLabel', 'Neue Fotos oder Videos hinzufügen:'))}</label>
            <div class="story-builder-upload-box">
                <input
                    type="file"
                    id="story-highlight-file-input"
                    accept="image/*,video/*"
                    multiple
                    aria-label="${escapeAttr(t('highlightsUploadLabel', 'Neue Fotos oder Videos hinzufügen'))}">
            </div>
        </div>

        <div class="story-builder-section">
            <div class="campus-field-label">${escapeHtml(t('highlightsSelectedSlides', 'Ausgewählte Stories'))} (${builderState.items.length})</div>
            ${itemsPreviewHtml}
        </div>

        <div class="story-builder-section">
            <div class="campus-field-label">${escapeHtml(t('highlightsFromPostsLabel', 'Oder aus deinen Campus-Beiträgen wählen:'))}</div>
            ${postPickerHtml}
        </div>

        <div class="story-builder-footer">
            <button
                type="button"
                id="story-highlight-save-btn"
                class="btn"
                ${builderState.isSaving ? 'disabled' : ''}>
                ${builderState.isSaving
                    ? escapeHtml(t('highlightsSaving', 'Speichere... ⏳'))
                    : (isEdit ? escapeHtml(t('highlightsSaveChanges', 'Änderungen speichern ✓')) : escapeHtml(t('highlightsCreateBtn', 'Highlight veröffentlichen ✨')))}
            </button>
            <div class="story-builder-footer-row">
                ${isEdit ? `
                    <button type="button" id="story-highlight-delete-btn" class="btn btn-secondary danger">
                        🗑️ ${escapeHtml(t('highlightsDeleteBtn', 'Highlight löschen'))}
                    </button>
                ` : ''}
                <button type="button" id="story-highlight-cancel-btn" class="btn btn-secondary">
                    ${escapeHtml(t('cancel', 'Abbrechen'))}
                </button>
            </div>
        </div>
    `;

    const titleInput = body.querySelector('#story-highlight-title-input');
    if (titleInput) {
        titleInput.addEventListener('input', (e) => {
            builderState.title = e.target.value;
        });
    }

    const fileInput = body.querySelector('#story-highlight-file-input');
    if (fileInput) {
        fileInput.addEventListener('change', async (event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = '';
            for (const file of files) {
                if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
                    alert('Nur Bild- oder Videodateien werden unterstützt.');
                    continue;
                }
                if (file.size > MAX_UPLOAD_BYTES) {
                    alert(`Die Datei „${file.name}“ ist größer als 25 MB.`);
                    continue;
                }
                const objectUrl = URL.createObjectURL(file);
                const mediaType = file.type.startsWith('video/') ? 'video' : 'image';
                const tempId = `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
                builderState.items.push({
                    tempId,
                    media_url: objectUrl,
                    media_type: mediaType,
                    caption: '',
                    file
                });
                if (!builderState.coverUrl) {
                    builderState.coverUrl = objectUrl;
                }
            }
            renderBuilderBody();
        });
    }

    body.querySelectorAll('[data-caption-temp-id]').forEach((inputEl) => {
        inputEl.addEventListener('input', (e) => {
            const tid = inputEl.getAttribute('data-caption-temp-id');
            const target = builderState.items.find((it) => it.tempId === tid);
            if (target) target.caption = e.target.value;
        });
    });

    body.querySelectorAll('[data-set-cover-temp-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const tid = btn.getAttribute('data-set-cover-temp-id');
            const target = builderState.items.find((it) => it.tempId === tid);
            if (target) {
                builderState.coverUrl = target.media_url;
                renderBuilderBody();
            }
        });
    });

    body.querySelectorAll('[data-remove-temp-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const tid = btn.getAttribute('data-remove-temp-id');
            const removed = builderState.items.find((it) => it.tempId === tid);
            builderState.items = builderState.items.filter((it) => it.tempId !== tid);
            if (removed && builderState.coverUrl === removed.media_url) {
                builderState.coverUrl = builderState.items[0]?.media_url || '';
            }
            renderBuilderBody();
        });
    });

    body.querySelectorAll('[data-toggle-post-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const postId = btn.getAttribute('data-toggle-post-id');
            const post = myUserPostsCache.find((p) => p.id === postId);
            if (!post) return;

            const existingIdx = builderState.items.findIndex((it) => it.source_post_id === postId);
            if (existingIdx > -1) {
                const removed = builderState.items[existingIdx];
                builderState.items.splice(existingIdx, 1);
                if (builderState.coverUrl === removed.media_url) {
                    builderState.coverUrl = builderState.items[0]?.media_url || '';
                }
            } else {
                const tempId = `post_${post.id}`;
                builderState.items.push({
                    tempId,
                    media_url: post.media_url,
                    media_type: post.media_type === 'video' ? 'video' : 'image',
                    caption: post.caption || '',
                    source_post_id: post.id
                });
                if (!builderState.coverUrl) {
                    builderState.coverUrl = post.media_url;
                }
            }
            renderBuilderBody();
        });
    });

    body.querySelector('#story-highlight-save-btn')?.addEventListener('click', saveHighlightFromBuilder);
    body.querySelector('#story-highlight-delete-btn')?.addEventListener('click', deleteHighlightFromBuilder);
    body.querySelector('#story-highlight-cancel-btn')?.addEventListener('click', closeHighlightBuilderModal);
}

export async function openHighlightBuilderModal(highlightId = null) {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich ein, um Story-Highlights zu erstellen.');
        return;
    }

    const modal = ensureBuilderModal();
    builderState.lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    builderState.isSaving = false;

    const myHighlights = highlightsStore.get(normalizeEmail(state.currentUserEmail)) || [];
    const existing = highlightId ? myHighlights.find((h) => h.id === highlightId) : null;

    if (existing) {
        builderState.mode = 'edit';
        builderState.editingHighlightId = existing.id;
        builderState.title = existing.title || '';
        builderState.coverUrl = existing.cover_url || existing.items?.[0]?.media_url || '';
        builderState.items = (existing.items || []).map((it, idx) => ({
            tempId: `existing_${it.id || idx}`,
            id: it.id,
            media_url: it.media_url,
            media_type: it.media_type === 'video' ? 'video' : 'image',
            caption: it.caption || '',
            source_post_id: it.source_post_id || null
        }));
    } else {
        builderState.mode = 'create';
        builderState.editingHighlightId = null;
        builderState.title = '';
        builderState.coverUrl = '';
        builderState.items = [];
    }

    await fetchMyPostsForHighlightPicker();
    renderBuilderBody();

    modal.classList.remove('hidden');
    requestAnimationFrame(() => {
        const input = document.getElementById('story-highlight-title-input');
        if (input) input.focus();
    });
}

export function closeHighlightBuilderModal() {
    const modal = document.getElementById('story-highlight-builder-modal');
    if (modal) modal.classList.add('hidden');
    if (builderState.lastFocused && builderState.lastFocused.isConnected) {
        builderState.lastFocused.focus();
    }
    builderState.lastFocused = null;
}

async function uploadHighlightSlideFile(file, ownerEmail) {
    let fileToUpload = file;
    if (file.type.startsWith('image/')) {
        try {
            fileToUpload = await resizeImageForHighlight(file, 1080);
        } catch (_e) {}
    }

    const ext = fileToUpload.name.includes('.')
        ? fileToUpload.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '')
        : (fileToUpload.type.startsWith('video/') ? 'mp4' : 'jpg');

    const safeUserKey = normalizeEmail(ownerEmail).replace(/[^a-z0-9._-]/g, '_');
    const filePath = `highlights/${safeUserKey}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext || 'jpg'}`;

    const { error: uploadError } = await _supabase.storage
        .from(CAMPUS_MEDIA_BUCKET)
        .upload(filePath, fileToUpload, {
            cacheControl: '3600',
            contentType: fileToUpload.type || undefined
        });

    if (uploadError) throw uploadError;

    const { data: urlData } = _supabase.storage
        .from(CAMPUS_MEDIA_BUCKET)
        .getPublicUrl(filePath);

    return urlData?.publicUrl || '';
}

async function saveHighlightFromBuilder() {
    if (builderState.isSaving) return;

    if (!state.currentUserEmail) {
        alert('Bitte logge dich ein.');
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert(t('highlightsOfflineSaveError', 'Du bist aktuell offline. Story-Highlights können erst wieder mit Internetverbindung gespeichert werden.'));
        return;
    }

    const title = String(builderState.title || '').trim();
    if (!title) {
        alert(t('highlightsMissingTitle', 'Bitte gib einen Namen für dein Story-Highlight ein.'));
        return;
    }

    if (!validateInputOrAlert(title)) {
        return;
    }

    if (builderState.items.length === 0) {
        alert(t('highlightsMissingSlides', 'Bitte füge mindestens ein Foto oder Video hinzu.'));
        return;
    }

    for (const item of builderState.items) {
        if (item.caption && !validateInputOrAlert(item.caption)) {
            return;
        }
    }

    builderState.isSaving = true;
    renderBuilderBody();

    const ownerEmail = normalizeEmail(state.currentUserEmail);

    try {
        const uploadedUrlMap = new Map();
        const preparedItems = [];

        for (let i = 0; i < builderState.items.length; i += 1) {
            const item = builderState.items[i];
            let finalUrl = item.media_url;

            if (item.file) {
                finalUrl = await uploadHighlightSlideFile(item.file, ownerEmail);
                uploadedUrlMap.set(item.media_url, finalUrl);
            }

            preparedItems.push({
                media_url: finalUrl,
                media_type: item.media_type === 'video' ? 'video' : 'image',
                caption: String(item.caption || '').trim(),
                source_post_id: item.source_post_id || null,
                sort_order: i
            });
        }

        let resolvedCoverUrl = builderState.coverUrl;
        if (uploadedUrlMap.has(resolvedCoverUrl)) {
            resolvedCoverUrl = uploadedUrlMap.get(resolvedCoverUrl);
        }
        if (!resolvedCoverUrl || !preparedItems.some((p) => p.media_url === resolvedCoverUrl)) {
            resolvedCoverUrl = preparedItems[0]?.media_url || '';
        }

        let highlightId = builderState.editingHighlightId;

        if (builderState.mode === 'edit' && highlightId) {
            const { error: updErr } = await _supabase
                .from('story_highlights')
                .update({
                    title,
                    cover_url: resolvedCoverUrl,
                    updated_at: new Date().toISOString()
                })
                .eq('id', highlightId)
                .ilike('owner_email', ownerEmail);

            if (updErr) throw updErr;

            const { error: delItemsErr } = await _supabase
                .from('story_highlight_items')
                .delete()
                .eq('highlight_id', highlightId);

            if (delItemsErr) throw delItemsErr;
        } else {
            highlightId = crypto.randomUUID();
            const existingList = highlightsStore.get(ownerEmail) || [];
            const { error: insErr } = await _supabase
                .from('story_highlights')
                .insert([{
                    id: highlightId,
                    owner_email: ownerEmail,
                    title,
                    cover_url: resolvedCoverUrl,
                    sort_order: existingList.length,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                }]);

            if (insErr) throw insErr;
        }

        const itemRows = preparedItems.map((it) => ({
            id: crypto.randomUUID(),
            highlight_id: highlightId,
            owner_email: ownerEmail,
            media_url: it.media_url,
            media_type: it.media_type,
            caption: it.caption,
            source_post_id: it.source_post_id,
            sort_order: it.sort_order,
            created_at: new Date().toISOString()
        }));

        const { error: insItemsErr } = await _supabase
            .from('story_highlight_items')
            .insert(itemRows);

        if (insItemsErr) throw insItemsErr;

        closeHighlightBuilderModal();
        await loadMyStoryHighlights();
    } catch (err) {
        console.error('Fehler beim Speichern des Story-Highlights:', err);
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
            alert('Netzwerkverlust beim Speichern des Story-Highlights.');
        } else {
            alert('Fehler beim Speichern: ' + (err.message || 'Unbekannter Fehler'));
        }
    } finally {
        builderState.isSaving = false;
        const modal = document.getElementById('story-highlight-builder-modal');
        if (modal && !modal.classList.contains('hidden')) {
            renderBuilderBody();
        }
    }
}

async function deleteHighlightFromBuilder() {
    const highlightId = builderState.editingHighlightId;
    if (!highlightId || !state.currentUserEmail) return;

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert('Offline – Story-Highlight kann ohne Internetverbindung nicht gelöscht werden.');
        return;
    }

    const confirmed = window.confirm(t('highlightsDeleteConfirm', 'Möchtest du dieses Story-Highlight wirklich löschen?'));
    if (!confirmed) return;

    try {
        const { error } = await _supabase
            .from('story_highlights')
            .delete()
            .eq('id', highlightId)
            .ilike('owner_email', normalizeEmail(state.currentUserEmail));

        if (error) throw error;

        closeHighlightBuilderModal();
        await loadMyStoryHighlights();
    } catch (err) {
        console.error('Fehler beim Löschen des Highlights:', err);
        if (isNetworkError(err)) renderOfflineBanner(true);
        alert('Fehler beim Löschen: ' + (err.message || 'Unbekannter Fehler'));
    }
}

/* ============================================================================
 * Story-Highlight-Viewer Modal (Vollbild-Player mit Segment-Timer)
 * ========================================================================== */

function ensureViewerModal() {
    let modal = document.getElementById('story-highlight-viewer-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'story-highlight-viewer-modal';
    modal.className = 'hidden story-viewer-backdrop';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'story-viewer-highlight-title');

    modal.innerHTML = `
        <div class="story-viewer-shell">
            <div class="story-viewer-progress-row" id="story-viewer-progress-row"></div>
            <div class="story-viewer-topbar">
                <div class="story-viewer-title-group">
                    <span id="story-viewer-highlight-title" class="story-viewer-title">Highlight</span>
                    <span id="story-viewer-slide-meta" class="story-viewer-meta"></span>
                </div>
                <div class="story-viewer-controls">
                    <button type="button" id="story-viewer-pause-btn" class="story-viewer-icon-btn" aria-label="Pause / Fortsetzen">⏸️</button>
                    <button type="button" id="story-viewer-edit-btn" class="story-viewer-icon-btn hidden" aria-label="Highlight bearbeiten">✎</button>
                    <button type="button" id="story-viewer-close-btn" class="story-viewer-icon-btn" aria-label="Story-Viewer schließen">✕</button>
                </div>
            </div>
            <div class="story-viewer-stage" id="story-viewer-stage">
                <button type="button" id="story-viewer-prev-zone" class="story-viewer-nav-zone prev" aria-label="Vorherige Story"></button>
                <div id="story-viewer-media-slot" class="story-viewer-media-slot"></div>
                <button type="button" id="story-viewer-next-zone" class="story-viewer-nav-zone next" aria-label="Nächste Story"></button>
                <button type="button" id="story-viewer-prev-arrow" class="story-viewer-arrow prev" aria-label="Zurück">‹</button>
                <button type="button" id="story-viewer-next-arrow" class="story-viewer-arrow next" aria-label="Weiter">›</button>
            </div>
            <div class="story-viewer-caption-bar" id="story-viewer-caption-bar"></div>
        </div>
    `;

    document.body.appendChild(modal);

    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            closeStoryHighlightViewer();
        }
    });

    modal.querySelector('#story-viewer-close-btn')?.addEventListener('click', closeStoryHighlightViewer);
    modal.querySelector('#story-viewer-pause-btn')?.addEventListener('click', toggleViewerPause);
    modal.querySelector('#story-viewer-prev-zone')?.addEventListener('click', goPrevStorySlide);
    modal.querySelector('#story-viewer-prev-arrow')?.addEventListener('click', goPrevStorySlide);
    modal.querySelector('#story-viewer-next-zone')?.addEventListener('click', goNextStorySlide);
    modal.querySelector('#story-viewer-next-arrow')?.addEventListener('click', goNextStorySlide);
    modal.querySelector('#story-viewer-edit-btn')?.addEventListener('click', () => {
        const hl = viewerState.highlights[viewerState.highlightIndex];
        closeStoryHighlightViewer();
        if (hl) openHighlightBuilderModal(hl.id);
    });

    return modal;
}

function stopViewerTimer() {
    if (viewerState.timerId) {
        clearInterval(viewerState.timerId);
        viewerState.timerId = null;
    }
}

function updateProgressBarsUi(activePercent = 0) {
    const row = document.getElementById('story-viewer-progress-row');
    if (!row) return;
    const fills = row.querySelectorAll('.story-viewer-progress-fill');
    fills.forEach((fill, idx) => {
        if (idx < viewerState.slideIndex) {
            fill.style.width = '100%';
        } else if (idx === viewerState.slideIndex) {
            fill.style.width = `${Math.min(100, Math.max(0, activePercent))}%`;
        } else {
            fill.style.width = '0%';
        }
    });
}

function renderActiveViewerSlide() {
    const hl = viewerState.highlights[viewerState.highlightIndex];
    if (!hl || !Array.isArray(hl.items) || hl.items.length === 0) {
        closeStoryHighlightViewer();
        return;
    }

    const slides = hl.items;
    if (viewerState.slideIndex < 0) viewerState.slideIndex = 0;
    if (viewerState.slideIndex >= slides.length) viewerState.slideIndex = slides.length - 1;

    const slide = slides[viewerState.slideIndex];
    const titleEl = document.getElementById('story-viewer-highlight-title');
    const metaEl = document.getElementById('story-viewer-slide-meta');
    const progressRow = document.getElementById('story-viewer-progress-row');
    const mediaSlot = document.getElementById('story-viewer-media-slot');
    const captionBar = document.getElementById('story-viewer-caption-bar');
    const editBtn = document.getElementById('story-viewer-edit-btn');
    const pauseBtn = document.getElementById('story-viewer-pause-btn');

    if (titleEl) titleEl.textContent = hl.title || 'Highlight';
    if (metaEl) {
        const dateLabel = slide.created_at
            ? new Date(slide.created_at).toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' })
            : '';
        metaEl.textContent = `${viewerState.slideIndex + 1} / ${slides.length}${dateLabel ? ' • ' + dateLabel : ''}`;
    }

    const isOwner = Boolean(
        state.currentUserEmail &&
        normalizeEmail(state.currentUserEmail) === normalizeEmail(viewerState.ownerEmail)
    );
    if (editBtn) {
        editBtn.classList.toggle('hidden', !isOwner);
    }
    if (pauseBtn) {
        pauseBtn.textContent = viewerState.isPaused ? '▶️' : '⏸️';
    }

    if (progressRow) {
        progressRow.innerHTML = slides.map(() => `
            <div class="story-viewer-progress-track">
                <div class="story-viewer-progress-fill" style="width: 0%;"></div>
            </div>
        `).join('');
    }

    stopViewerTimer();
    viewerState.progressElapsedMs = 0;
    viewerState.lastTickAt = Date.now();
    updateProgressBarsUi(0);

    if (mediaSlot) {
        if (slide.media_type === 'video') {
            mediaSlot.innerHTML = `
                <video
                    id="story-viewer-active-video"
                    src="${escapeAttr(slide.media_url)}"
                    autoplay
                    playsinline
                    controls
                    class="story-viewer-media"></video>
            `;
            const videoEl = document.getElementById('story-viewer-active-video');
            if (videoEl) {
                videoEl.onended = () => {
                    if (!viewerState.isPaused) goNextStorySlide();
                };
                videoEl.ontimeupdate = () => {
                    if (videoEl.duration && !Number.isNaN(videoEl.duration)) {
                        updateProgressBarsUi((videoEl.currentTime / videoEl.duration) * 100);
                    }
                };
                if (viewerState.isPaused) {
                    videoEl.pause();
                } else {
                    videoEl.play().catch(() => {});
                }
            }
        } else {
            mediaSlot.innerHTML = `
                <img
                    src="${escapeAttr(slide.media_url)}"
                    alt="${escapeAttr(slide.caption || hl.title || 'Story')}"
                    class="story-viewer-media">
            `;
            startImageProgressTimer();
        }
    }

    if (captionBar) {
        if (slide.caption) {
            captionBar.innerHTML = `<p class="story-viewer-caption-text">${formatCaptionWithHashtags(slide.caption)}</p>`;
            captionBar.classList.remove('hidden');
            captionBar.querySelectorAll('.story-viewer-hashtag').forEach((tagBtn) => {
                tagBtn.addEventListener('click', () => {
                    const tag = tagBtn.getAttribute('data-hashtag');
                    closeStoryHighlightViewer();
                    if (typeof window.searchByHashtag === 'function' && tag) {
                        window.searchByHashtag(tag);
                    }
                });
            });
        } else {
            captionBar.innerHTML = '';
            captionBar.classList.add('hidden');
        }
    }
}

function startImageProgressTimer() {
    stopViewerTimer();
    viewerState.lastTickAt = Date.now();
    viewerState.timerId = setInterval(() => {
        if (viewerState.isPaused) {
            viewerState.lastTickAt = Date.now();
            return;
        }
        const now = Date.now();
        viewerState.progressElapsedMs += now - viewerState.lastTickAt;
        viewerState.lastTickAt = now;

        const percent = (viewerState.progressElapsedMs / IMAGE_SLIDE_DURATION_MS) * 100;
        updateProgressBarsUi(percent);

        if (viewerState.progressElapsedMs >= IMAGE_SLIDE_DURATION_MS) {
            goNextStorySlide();
        }
    }, 50);
}

function toggleViewerPause() {
    viewerState.isPaused = !viewerState.isPaused;
    viewerState.lastTickAt = Date.now();
    const pauseBtn = document.getElementById('story-viewer-pause-btn');
    if (pauseBtn) pauseBtn.textContent = viewerState.isPaused ? '▶️' : '⏸️';

    const videoEl = document.getElementById('story-viewer-active-video');
    if (videoEl) {
        if (viewerState.isPaused) {
            videoEl.pause();
        } else {
            videoEl.play().catch(() => {});
        }
    }
}

function goNextStorySlide() {
    const hl = viewerState.highlights[viewerState.highlightIndex];
    if (!hl) {
        closeStoryHighlightViewer();
        return;
    }

    if (viewerState.slideIndex + 1 < hl.items.length) {
        viewerState.slideIndex += 1;
        renderActiveViewerSlide();
        return;
    }

    if (viewerState.highlightIndex + 1 < viewerState.highlights.length) {
        viewerState.highlightIndex += 1;
        viewerState.slideIndex = 0;
        renderActiveViewerSlide();
        return;
    }

    closeStoryHighlightViewer();
}

function goPrevStorySlide() {
    if (viewerState.slideIndex > 0) {
        viewerState.slideIndex -= 1;
        renderActiveViewerSlide();
        return;
    }

    if (viewerState.highlightIndex > 0) {
        viewerState.highlightIndex -= 1;
        const prevHl = viewerState.highlights[viewerState.highlightIndex];
        viewerState.slideIndex = Math.max(0, (prevHl?.items?.length || 1) - 1);
        renderActiveViewerSlide();
        return;
    }

    viewerState.slideIndex = 0;
    renderActiveViewerSlide();
}

export async function openStoryHighlightViewer(ownerEmail, highlightId) {
    const emailNorm = normalizeEmail(ownerEmail);
    let list = highlightsStore.get(emailNorm);
    if (!Array.isArray(list) || list.length === 0) {
        list = await fetchHighlightsForUser(emailNorm);
    }

    const playable = (list || []).filter((h) => Array.isArray(h.items) && h.items.length > 0);
    if (playable.length === 0) {
        const isOwner = Boolean(state.currentUserEmail && normalizeEmail(state.currentUserEmail) === emailNorm);
        if (isOwner) {
            openHighlightBuilderModal(highlightId);
        } else {
            alert(t('highlightsEmptyViewer', 'Dieses Story-Highlight enthält noch keine Einträge.'));
        }
        return;
    }

    const startIdx = Math.max(0, playable.findIndex((h) => h.id === highlightId));
    const modal = ensureViewerModal();

    viewerState.lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    viewerState.highlights = playable;
    viewerState.highlightIndex = startIdx;
    viewerState.slideIndex = 0;
    viewerState.isPaused = false;
    viewerState.ownerEmail = emailNorm;

    modal.classList.remove('hidden');
    renderActiveViewerSlide();

    requestAnimationFrame(() => {
        document.getElementById('story-viewer-close-btn')?.focus();
    });
}

export function closeStoryHighlightViewer() {
    stopViewerTimer();
    const videoEl = document.getElementById('story-viewer-active-video');
    if (videoEl) {
        videoEl.pause();
        videoEl.src = '';
    }
    const modal = document.getElementById('story-highlight-viewer-modal');
    if (modal) modal.classList.add('hidden');
    if (viewerState.lastFocused && viewerState.lastFocused.isConnected) {
        viewerState.lastFocused.focus();
    }
    viewerState.lastFocused = null;
}

document.addEventListener('keydown', (event) => {
    const viewerModal = document.getElementById('story-highlight-viewer-modal');
    if (viewerModal && !viewerModal.classList.contains('hidden')) {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeStoryHighlightViewer();
            return;
        }
        if (event.key === 'ArrowRight') {
            event.preventDefault();
            goNextStorySlide();
            return;
        }
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            goPrevStorySlide();
            return;
        }
        if (event.key === ' ') {
            const activeTag = document.activeElement?.tagName?.toLowerCase();
            if (activeTag !== 'button' && activeTag !== 'input' && activeTag !== 'textarea') {
                event.preventDefault();
                toggleViewerPause();
            }
        }
        return;
    }

    const builderModal = document.getElementById('story-highlight-builder-modal');
    if (builderModal && !builderModal.classList.contains('hidden') && event.key === 'Escape') {
        event.preventDefault();
        closeHighlightBuilderModal();
    }
});

window.loadMyStoryHighlights = loadMyStoryHighlights;
window.loadPublicStoryHighlights = loadPublicStoryHighlights;
window.openHighlightBuilderModal = openHighlightBuilderModal;
window.closeHighlightBuilderModal = closeHighlightBuilderModal;
window.openStoryHighlightViewer = openStoryHighlightViewer;
window.closeStoryHighlightViewer = closeStoryHighlightViewer;