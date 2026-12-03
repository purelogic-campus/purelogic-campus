// js/features/board.js - Schwarzes Brett & Marktplatz für PURE LOGIC (inkl. A11y, Theme-Kontrast, Escape, Fokus-Management & Offline-Fallback)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';

const BOARD_CACHE_KEY = 'pure_logic_board_cache_v1';
let previousFocusBoard = null;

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

function readCachedBoardPosts() {
    try {
        const raw = localStorage.getItem(BOARD_CACHE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
        return [];
    }
}

function writeCachedBoardPosts(posts) {
    try {
        if (!Array.isArray(posts)) return;
        localStorage.setItem(BOARD_CACHE_KEY, JSON.stringify(posts.slice(0, 50)));
    } catch (_e) {}
}

export async function openBlackboardModal() {
    previousFocusBoard = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = document.getElementById('blackboard-modal') || createBlackboardModal();
    modal.classList.remove('hidden');

    const titleInput = document.getElementById('board-title-input');
    if (titleInput) {
        requestAnimationFrame(() => titleInput.focus());
    }

    await loadBlackboardPosts();
}

export function closeBlackboardModal() {
    const modal = document.getElementById('blackboard-modal');
    if (modal) modal.classList.add('hidden');
    if (previousFocusBoard && previousFocusBoard.isConnected) {
        previousFocusBoard.focus();
    }
    previousFocusBoard = null;
}

function createBlackboardModal() {
    const modalDiv = document.createElement('div');
    modalDiv.id = 'blackboard-modal';
    modalDiv.className = 'hidden';
    modalDiv.setAttribute('role', 'dialog');
    modalDiv.setAttribute('aria-modal', 'true');
    modalDiv.setAttribute('aria-labelledby', 'blackboard-modal-title');
    modalDiv.style.cssText = 'position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0,0,0,0.85); z-index: 9999; display: flex; justify-content: center; align-items: center; backdrop-filter: blur(5px);';
    modalDiv.innerHTML = `
        <div style="background: var(--card); border: 1px solid var(--border); color: var(--text); width: 92%; max-width: 500px; height: 85vh; border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.5);">
            <div style="padding: 14px 16px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center;">
                <h3 id="blackboard-modal-title" style="font-size: 16px; font-weight: 900; color: var(--text); margin: 0;">📌 Schwarzes Brett & Marktplatz</h3>
                <button type="button" onclick="closeBlackboardModal()" aria-label="Schwarzes Brett schließen" style="background: transparent; border: none; color: var(--text-muted); font-size: 18px; cursor: pointer; padding: 4px 8px; border-radius: 8px;">✕</button>
            </div>
            
            <div style="padding: 12px 16px; border-bottom: 1px solid var(--border); background: var(--surface-subtle); display: flex; flex-direction: column; gap: 8px;">
                <h4 style="font-size: 12px; font-weight: 800; color: var(--primary-text); margin: 0;">+ Neuen Eintrag erstellen</h4>
                <input type="text" id="board-title-input" aria-label="Titel des Eintrags" placeholder="Titel (z. B. Suche WG-Zimmer in 8. Bezirk)" style="font-size: 11px; padding: 8px 10px; background: var(--input-bg); border: 1px solid var(--border); border-radius: 8px; color: var(--text); margin-bottom: 0;">
                <div style="display: flex; gap: 6px;">
                    <select id="board-category-select" aria-label="Kategorie wählen" style="flex: 1; font-size: 11px; padding: 8px; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 8px; margin-bottom: 0;">
                        <option value="WG & Wohnen">🏠 WG & Wohnen</option>
                        <option value="Lernpartner">📚 Lernpartner</option>
                        <option value="Bücher & Skripten">📖 Bücher & Skripten</option>
                        <option value="Jobs & Sonstiges">💼 Jobs & Sonstiges</option>
                    </select>
                </div>
                <textarea id="board-desc-input" rows="2" aria-label="Beschreibung und Kontaktinfos" placeholder="Beschreibung, Details und Kontaktinfos..." style="font-size: 11px; padding: 8px 10px; background: var(--input-bg); border: 1px solid var(--border); border-radius: 8px; color: var(--text); resize: none; margin-bottom: 0;"></textarea>
                <button type="button" onclick="window.submitBlackboardPost()" class="btn" style="padding: 8px; font-size: 11px; font-weight: 800; background: var(--gradient-main); margin-top: 2px;">Eintrag veröffentlichen 🚀</button>
            </div>

            <div id="board-posts-container" aria-live="polite" style="flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px;">
                <p style="color: var(--text-muted); font-size: 12px; text-align: center;">Lade Anzeigen...</p>
            </div>
        </div>
    `;
    modalDiv.addEventListener('click', (event) => {
        if (event.target === modalDiv) {
            closeBlackboardModal();
        }
    });
    document.body.appendChild(modalDiv);
    return modalDiv;
}

async function renderBoardPostsList(container, posts, isOfflineFallback = false) {
    if (!posts || posts.length === 0) {
        if (isOfflineFallback) {
            container.innerHTML = `
                <div class="offline-fallback-box">
                    <div class="offline-fallback-title">📡 Du bist aktuell offline</div>
                    <div class="offline-fallback-desc">Es sind noch keine zwischengespeicherten Anzeigen vorhanden.</div>
                    <button type="button" onclick="window.loadBlackboardPosts()" class="btn btn-secondary btn-sm">Erneut versuchen 🔄</button>
                </div>
            `;
        } else {
            container.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align: center; padding: 20px;">Noch keine Anzeigen am Schwarzen Brett. Erstelle den ersten Eintrag! 📌</p>';
        }
        return;
    }

    container.innerHTML = '';

    if (isOfflineFallback) {
        const offlineNotice = document.createElement('div');
        offlineNotice.className = 'offline-fallback-box';
        offlineNotice.style.margin = '0 0 6px 0';
        offlineNotice.innerHTML = `
            <div class="offline-fallback-title">📡 Offline-Modus (zwischengespeicherte Anzeigen)</div>
            <div class="offline-fallback-desc">Neue Einträge können erstellt werden, sobald wieder eine Verbindung besteht.</div>
            <button type="button" onclick="window.loadBlackboardPosts()" class="btn btn-secondary btn-sm">Neu verbinden 🔄</button>
        `;
        container.appendChild(offlineNotice);
    }

    for (const post of posts) {
        const authorEmail = String(post.author_email || '');
        let authorName = authorEmail ? authorEmail.split('@')[0] : 'Student';
        let authorAvatar = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150';

        if (!isOfflineFallback && isDeviceOnline() && authorEmail) {
            try {
                const { data: userData } = await _supabase
                    .from('users')
                    .select('full_name, username, avatar_url')
                    .eq('email', authorEmail)
                    .maybeSingle();

                if (userData) {
                    authorName = userData.full_name || userData.username || authorName;
                    if (userData.avatar_url) authorAvatar = userData.avatar_url;
                }
            } catch (e) {}
        }

        const card = document.createElement('div');
        card.style.cssText = 'background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 6px;';
        card.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 10px; font-weight: 800; background: rgba(99,102,241,0.18); color: var(--primary-text); padding: 2px 8px; border-radius: 12px; border: 1px solid rgba(99,102,241,0.35);">${escapeHtml(post.category)}</span>
                <span style="font-size: 10px; color: var(--text-muted);">${new Date(post.created_at).toLocaleDateString()}</span>
            </div>
            <h4 style="font-size: 13px; font-weight: 800; color: var(--text); margin: 0;">${escapeHtml(post.title)}</h4>
            <p style="font-size: 12px; color: var(--text-muted); margin: 0; word-break: break-word; line-height: 1.4;">${escapeHtml(post.description)}</p>
            <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px; border-top: 1px solid var(--border); padding-top: 6px;">
                <button type="button" onclick="window.openPublicProfile('${escapeHtml(authorEmail)}')" aria-label="Profil von ${escapeHtml(authorName)} öffnen" style="display: inline-flex; align-items: center; gap: 6px; cursor: pointer; background: transparent; border: none; padding: 2px 4px; border-radius: 8px;">
                    <img src="${authorAvatar}" alt="Avatar von ${escapeHtml(authorName)}" style="width: 22px; height: 22px; border-radius: 50%; object-fit: cover; border: 1px solid var(--primary);">
                    <span style="font-size: 11px; font-weight: 700; color: var(--text);">${escapeHtml(authorName)}</span>
                </button>
                ${state.currentUserEmail && state.currentUserEmail !== authorEmail ? `
                <button type="button" onclick="window.openDirectMessageWith('${escapeHtml(authorEmail)}')" class="btn" style="width: auto; padding: 4px 10px; font-size: 10px; font-weight: 800; background: var(--gradient-main); margin-top: 0;">Nachricht senden 💬</button>
                ` : ''}
            </div>
        `;
        container.appendChild(card);
    }
}

export async function loadBlackboardPosts() {
    const container = document.getElementById('board-posts-container');
    if (!container) return;

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        await renderBoardPostsList(container, readCachedBoardPosts(), true);
        return;
    }

    container.innerHTML = '<p style="color: var(--text-muted); font-size: 12px; text-align: center;">Lade Anzeigen...</p>';

    try {
        const { data: posts, error } = await _supabase
            .from('blackboard_posts')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;

        renderOfflineBanner(false);
        writeCachedBoardPosts(posts || []);
        await renderBoardPostsList(container, posts || [], false);
    } catch (err) {
        console.error('Fehler beim Laden des Schwarzen Bretts:', err);
        const offline = isNetworkError(err);
        if (offline) {
            renderOfflineBanner(true);
            const cached = readCachedBoardPosts();
            if (cached.length > 0) {
                await renderBoardPostsList(container, cached, true);
                return;
            }
        }
        container.innerHTML = `
            <div style="color: #ef4444; font-size: 12px; text-align: center; padding: 20px;">
                <div>${offline ? '📡 Offline – Anzeigen konnten nicht geladen werden.' : 'Fehler beim Laden der Anzeigen.'}</div>
                <button type="button" onclick="window.loadBlackboardPosts()" class="btn btn-secondary btn-sm" style="margin-top: 8px;">Erneut versuchen 🔄</button>
            </div>
        `;
    }
}

window.submitBlackboardPost = async function() {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich ein, um eine Anzeige aufzugeben.');
        return;
    }

    if (!isDeviceOnline()) {
        renderOfflineBanner(true);
        alert('Keine Internetverbindung. Deine Anzeige konnte im Offline-Modus nicht veröffentlicht werden.');
        return;
    }

    const titleInput = document.getElementById('board-title-input');
    const descInput = document.getElementById('board-desc-input');
    const categorySelect = document.getElementById('board-category-select');

    if (!titleInput || !descInput || !categorySelect) return;

    const title = titleInput.value.trim();
    const description = descInput.value.trim();
    const category = categorySelect.value;

    if (!title || !description) {
        alert('Bitte Titel und Beschreibung ausfüllen.');
        return;
    }

    if (!validateInputOrAlert(title + ' ' + description)) {
        return;
    }

    try {
        const { error } = await _supabase
            .from('blackboard_posts')
            .insert([
                {
                    id: crypto.randomUUID(),
                    author_email: state.currentUserEmail,
                    title: title,
                    description: description,
                    category: category,
                    created_at: new Date().toISOString()
                }
            ]);

        if (error) throw error;

        titleInput.value = '';
        descInput.value = '';
        alert('Anzeige erfolgreich am Schwarzen Brett veröffentlicht! 📌');
        await loadBlackboardPosts();

    } catch (err) {
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
            alert('Netzwerkverlust beim Veröffentlichen. Bitte prüfe deine Verbindung und versuche es erneut.');
        } else {
            alert('Fehler beim Veröffentlichen: ' + err.message);
        }
    }
};

document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const modal = document.getElementById('blackboard-modal');
    if (modal && !modal.classList.contains('hidden')) {
        closeBlackboardModal();
    }
});

window.openBlackboardModal = openBlackboardModal;
window.closeBlackboardModal = closeBlackboardModal;
window.loadBlackboardPosts = loadBlackboardPosts;