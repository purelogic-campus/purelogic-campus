// js/features/live-moderation.js • Moderatoren-Rollenverwaltung im Live-Stream (Punkt 59)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';

const LOCAL_MODERATORS_KEY = 'pure_logic_stream_moderators_v1';

const activeStreamModerators = new Set();
let streamModeratorsChannel = null;
let currentModContext = {
    streamId: null,
    hostEmail: '',
    participants: [],
    onModeratorsChanged: null,
    onSendSignal: null,
    onUserActivity: null
};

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

function canPollNetwork() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function readLocalModeratorsMap() {
    try {
        const raw = localStorage.getItem(LOCAL_MODERATORS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_e) {
        return {};
    }
}

function writeLocalModeratorsForHost(hostEmail, moderatorEmails) {
    const key = String(hostEmail || '').trim().toLowerCase();
    if (!key) return;
    try {
        const map = readLocalModeratorsMap();
        map[key] = Array.from(
            new Set((moderatorEmails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))
        );
        localStorage.setItem(LOCAL_MODERATORS_KEY, JSON.stringify(map));
    } catch (_e) {}
}

export function getStreamModeratorsList() {
    return Array.from(activeStreamModerators);
}

export function isStreamModerator(userEmail, hostEmail = '') {
    const normUser = String(userEmail || '').trim().toLowerCase();
    const normHost = String(hostEmail || currentModContext.hostEmail || '').trim().toLowerCase();
    if (!normUser || (normHost && normUser === normHost)) return false;
    return activeStreamModerators.has(normUser);
}

export function canModerateStream(userEmail, hostEmail = '') {
    const normUser = String(userEmail || state.currentUserEmail || '').trim().toLowerCase();
    const normHost = String(hostEmail || currentModContext.hostEmail || '').trim().toLowerCase();
    if (!normUser) return false;
    if (normHost && normUser === normHost) return true;
    return activeStreamModerators.has(normUser);
}

export function setLiveModerationContext(ctx = {}) {
    currentModContext = {
        ...currentModContext,
        ...ctx
    };
}

export function clearStreamModerators() {
    activeStreamModerators.clear();
    unsubscribeFromStreamModerators();
    currentModContext = {
        streamId: null,
        hostEmail: '',
        participants: [],
        onModeratorsChanged: null,
        onSendSignal: null,
        onUserActivity: null
    };
}

export async function loadStreamModerators(hostEmail) {
    const normalizedHost = String(hostEmail || currentModContext.hostEmail || '').trim().toLowerCase();
    activeStreamModerators.clear();
    if (!normalizedHost) return [];

    const localMap = readLocalModeratorsMap();
    const localList = Array.isArray(localMap[normalizedHost]) ? localMap[normalizedHost] : [];
    localList.forEach((email) => {
        if (email && email !== normalizedHost) {
            activeStreamModerators.add(String(email).toLowerCase());
        }
    });

    if (canPollNetwork()) {
        try {
            const { data, error } = await _supabase
                .from('live_stream_moderators')
                .select('moderator_email')
                .eq('host_email', normalizedHost);

            if (!error && Array.isArray(data)) {
                activeStreamModerators.clear();
                data.forEach((row) => {
                    const modEmail = String(row?.moderator_email || '').trim().toLowerCase();
                    if (modEmail && modEmail !== normalizedHost) {
                        activeStreamModerators.add(modEmail);
                    }
                });
                writeLocalModeratorsForHost(normalizedHost, Array.from(activeStreamModerators));
            }
        } catch (_e) {}
    }

    return Array.from(activeStreamModerators);
}

export function syncModeratorsFromBroadcast(hostEmail, list) {
    const normalizedHost = String(hostEmail || currentModContext.hostEmail || '').trim().toLowerCase();
    if (!Array.isArray(list)) return;

    activeStreamModerators.clear();
    list.forEach((m) => {
        const norm = String(m || '').trim().toLowerCase();
        if (norm && norm !== normalizedHost) {
            activeStreamModerators.add(norm);
        }
    });
    if (normalizedHost) {
        writeLocalModeratorsForHost(normalizedHost, Array.from(activeStreamModerators));
    }
    renderModeratorsListInModal();
}

export function unsubscribeFromStreamModerators() {
    if (streamModeratorsChannel) {
        try {
            _supabase.removeChannel(streamModeratorsChannel);
        } catch (_e) {}
        streamModeratorsChannel = null;
    }
}

export function subscribeToStreamModerators(hostEmail, onChangeCallback = null) {
    unsubscribeFromStreamModerators();
    const normalizedHost = String(hostEmail || '').trim().toLowerCase();
    if (!normalizedHost || !canPollNetwork()) return;

    try {
        streamModeratorsChannel = _supabase
            .channel(`live-stream-mods-role-${normalizedHost}`)
            .on(
                'postgres_changes',
                {
                    event: '*',
                    schema: 'public',
                    table: 'live_stream_moderators',
                    filter: `host_email=eq.${normalizedHost}`
                },
                async () => {
                    await loadStreamModerators(normalizedHost);
                    renderModeratorsListInModal();
                    if (typeof onChangeCallback === 'function') {
                        await onChangeCallback();
                    } else if (typeof currentModContext.onModeratorsChanged === 'function') {
                        await currentModContext.onModeratorsChanged();
                    }
                }
            )
            .subscribe();
    } catch (_e) {}
}

async function resolveModeratorTargetEmail(rawIdentifier, participants = []) {
    const cleaned = String(rawIdentifier || '').trim().toLowerCase();
    if (!cleaned) return '';
    if (cleaned.includes('@')) return cleaned;

    const handle = cleaned.replace(/^@+/, '');
    if (!handle) return '';

    if (canPollNetwork()) {
        try {
            const { data } = await _supabase
                .from('users')
                .select('email')
                .ilike('username', handle)
                .limit(1)
                .maybeSingle();

            if (data?.email) {
                return String(data.email).trim().toLowerCase();
            }
        } catch (_e) {}
    }

    for (const participantEmail of participants) {
        if (String(participantEmail).toLowerCase().split('@')[0] === handle) {
            return String(participantEmail).toLowerCase();
        }
    }

    return handle;
}

export function renderModeratorsListInModal() {
    const listEl = document.getElementById('active-moderators-list');
    if (!listEl) return;

    const mods = Array.from(activeStreamModerators);
    if (mods.length === 0) {
        listEl.innerHTML = '<p style="font-size: 11px; color: var(--text-muted); text-align: center; padding: 12px;">Noch keine Moderatoren ernannt.</p>';
        return;
    }

    listEl.innerHTML = '';
    mods.forEach((modEmail) => {
        const shortName = modEmail.split('@')[0];
        const row = document.createElement('div');
        row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-radius: 10px; background: var(--surface-subtle); border: 1px solid var(--border);';
        row.innerHTML = `
            <div style="min-width: 0;">
                <div style="font-size: 12px; font-weight: 800; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">🛡️ ${escapeHtml(shortName)}</div>
                <div style="font-size: 10px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(modEmail)}</div>
            </div>
            <button type="button" onclick="revokeStreamModerator('${escapeAttr(modEmail)}')" style="background: rgba(239,68,68,0.18); border: 1px solid rgba(239,68,68,0.45); color: #fca5a5; border-radius: 8px; padding: 5px 9px; font-size: 10px; font-weight: 800; cursor: pointer; white-space: nowrap;">Entfernen ✕</button>
        `;
        listEl.appendChild(row);
    });
}

function ensureModeratorManagerModalInDom() {
    let modal = document.getElementById('stream-moderator-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'stream-moderator-modal';
    modal.className = 'hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'stream-moderator-modal-title');
    modal.style.cssText = 'position: fixed; inset: 0; background: rgba(9, 13, 22, 0.92); z-index: 30000; display: flex; align-items: center; justify-content: center; padding: 16px; backdrop-filter: blur(6px);';

    modal.innerHTML = `
        <div class="container-box" style="width: 100%; max-width: 450px; max-height: 85vh; display: flex; flex-direction: column; border: 1px solid rgba(16, 185, 129, 0.5); box-shadow: 0 20px 50px rgba(0,0,0,0.85);">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
                <h3 id="stream-moderator-modal-title" style="font-size: 16px; font-weight: 900; color: #10b981; margin: 0;">🛡️ Stream-Moderatoren verwalten</h3>
                <button type="button" onclick="closeModeratorManagerModal()" aria-label="Moderatoren-Fenster schließen" style="background: rgba(255,255,255,0.08); border: 1px solid var(--border); color: var(--text); width: 30px; height: 30px; border-radius: 50%; cursor: pointer; font-weight: 900;">✕</button>
            </div>
            <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 12px; line-height: 1.4;">
                Ernannte Moderatoren erhalten in deinen Streams dieselben <strong>Mute-, Timeout- & Bann-Rechte</strong> wie du.
            </p>

            <label for="mod-target-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Zuschauer zum Moderator ernennen (E-Mail oder @Benutzername):</label>
            <div style="display: flex; gap: 6px; margin-bottom: 6px;">
                <input type="text" id="mod-target-input" list="mod-participants-datalist" placeholder="z. B. user@uni.ac.at oder @username" style="margin: 0; flex: 1;">
                <datalist id="mod-participants-datalist"></datalist>
                <button type="button" onclick="assignStreamModerator()" class="btn" style="margin: 0; width: auto; padding: 0 14px; background: linear-gradient(135deg, #10b981, #059669); color: #fff; font-size: 11px; font-weight: 900; white-space: nowrap;">Ernennen +</button>
            </div>
            <div id="mod-form-error" class="hidden" role="alert" style="font-size: 11px; color: #ef4444; font-weight: 700; margin-bottom: 8px;"></div>

            <div style="font-size: 11px; font-weight: 800; color: var(--text); margin: 10px 0 6px 0;">Aktive Moderatoren:</div>
            <div id="active-moderators-list" style="flex: 1; max-height: 220px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px;"></div>

            <button type="button" onclick="closeModeratorManagerModal()" class="btn btn-secondary" style="margin-top: 0;">Schließen</button>
        </div>
    `;

    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModeratorManagerModal();
    });

    document.body.appendChild(modal);
    return modal;
}

export async function openModeratorManagerModal(prefillTargetEmail = '', options = {}) {
    if (options && typeof options === 'object') {
        setLiveModerationContext(options);
    }
    if (typeof currentModContext.onUserActivity === 'function') {
        currentModContext.onUserActivity();
    }

    const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
    const hostNorm = String(currentModContext.hostEmail || '').trim().toLowerCase();
    if (!myEmail || !hostNorm || myEmail !== hostNorm) {
        alert('Nur der Streamer kann Moderatoren ernennen oder entfernen.');
        return;
    }

    const modal = ensureModeratorManagerModalInDom();
    const targetInput = document.getElementById('mod-target-input');
    const errorBox = document.getElementById('mod-form-error');
    const datalist = document.getElementById('mod-participants-datalist');

    if (datalist) {
        datalist.innerHTML = '';
        (currentModContext.participants || []).forEach((email) => {
            if (email && email.toLowerCase() !== myEmail) {
                const opt = document.createElement('option');
                opt.value = email;
                datalist.appendChild(opt);
            }
        });
    }

    if (targetInput) targetInput.value = prefillTargetEmail || '';
    if (errorBox) {
        errorBox.textContent = '';
        errorBox.classList.add('hidden');
    }

    modal.classList.remove('hidden');
    await loadStreamModerators(hostNorm);
    renderModeratorsListInModal();

    requestAnimationFrame(() => {
        targetInput?.focus();
    });
}

export function closeModeratorManagerModal() {
    const modal = document.getElementById('stream-moderator-modal');
    if (modal) modal.classList.add('hidden');
}

export async function assignStreamModerator(targetOverride = '') {
    if (typeof currentModContext.onUserActivity === 'function') {
        currentModContext.onUserActivity();
    }

    const targetInput = document.getElementById('mod-target-input');
    const targetRaw = String(targetOverride || targetInput?.value || '').trim();
    const errorBox = document.getElementById('mod-form-error');

    const showErr = (msg) => {
        if (errorBox) {
            errorBox.textContent = msg;
            errorBox.classList.remove('hidden');
        } else {
            alert(msg);
        }
    };

    const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
    const hostNorm = String(currentModContext.hostEmail || '').trim().toLowerCase();

    if (!myEmail || !hostNorm || myEmail !== hostNorm) {
        showErr('Nur der Streamer kann Moderatoren ernennen.');
        return;
    }

    if (!targetRaw) {
        showErr('Bitte gib die E-Mail-Adresse oder den @Benutzernamen ein.');
        return;
    }

    const resolvedTarget = await resolveModeratorTargetEmail(targetRaw, currentModContext.participants || []);
    if (!resolvedTarget) {
        showErr('Benutzer konnte nicht eindeutig gefunden werden.');
        return;
    }

    if (resolvedTarget === hostNorm) {
        showErr('Du bist als Streamer bereits Host mit allen Rechten.');
        return;
    }

    if (activeStreamModerators.has(resolvedTarget)) {
        showErr(`${resolvedTarget} ist bereits als Moderator eingetragen.`);
        return;
    }

    activeStreamModerators.add(resolvedTarget);
    writeLocalModeratorsForHost(hostNorm, Array.from(activeStreamModerators));

    if (canPollNetwork()) {
        try {
            const { error } = await _supabase
                .from('live_stream_moderators')
                .upsert([
                    {
                        id: (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
                            ? crypto.randomUUID()
                            : `mod_${Date.now()}`,
                        host_email: hostNorm,
                        moderator_email: resolvedTarget,
                        assigned_by: myEmail,
                        created_at: new Date().toISOString()
                    }
                ], { onConflict: 'host_email, moderator_email' });

            if (error && isNetworkError(error)) {
                renderOfflineBanner(true);
            }
        } catch (_dbErr) {}

        if (currentModContext.streamId) {
            try {
                await _supabase.from('live_chat_messages').insert([
                    {
                        id: crypto.randomUUID(),
                        stream_id: currentModContext.streamId,
                        sender_email: state.currentUserEmail,
                        message_text: `🛡️ ${resolvedTarget.split('@')[0]} wurde zum Stream-Moderator ernannt!`,
                        created_at: new Date().toISOString()
                    }
                ]);
            } catch (_chatErr) {}
        }
    }

    if (typeof currentModContext.onSendSignal === 'function') {
        currentModContext.onSendSignal({
            type: 'moderator-updated',
            action: 'assign',
            host_email: hostNorm,
            moderator_email: resolvedTarget,
            moderators: Array.from(activeStreamModerators)
        });
    }

    if (targetInput) targetInput.value = '';
    if (errorBox) errorBox.classList.add('hidden');
    renderModeratorsListInModal();
    if (typeof currentModContext.onModeratorsChanged === 'function') {
        await currentModContext.onModeratorsChanged();
    }
    alert(`🛡️ ${resolvedTarget} ist jetzt Stream-Moderator!`);
}

export async function revokeStreamModerator(modEmail) {
    if (typeof currentModContext.onUserActivity === 'function') {
        currentModContext.onUserActivity();
    }

    const myEmail = String(state.currentUserEmail || '').trim().toLowerCase();
    const hostNorm = String(currentModContext.hostEmail || '').trim().toLowerCase();
    if (!myEmail || !hostNorm || myEmail !== hostNorm) return;

    const targetNorm = String(modEmail || '').trim().toLowerCase();
    if (!targetNorm) return;

    activeStreamModerators.delete(targetNorm);
    writeLocalModeratorsForHost(hostNorm, Array.from(activeStreamModerators));

    if (canPollNetwork()) {
        try {
            await _supabase
                .from('live_stream_moderators')
                .delete()
                .eq('host_email', hostNorm)
                .eq('moderator_email', targetNorm);
        } catch (_e) {}

        if (currentModContext.streamId) {
            try {
                await _supabase.from('live_chat_messages').insert([
                    {
                        id: crypto.randomUUID(),
                        stream_id: currentModContext.streamId,
                        sender_email: state.currentUserEmail,
                        message_text: `🛡️ Moderatoren-Rolle von ${targetNorm.split('@')[0]} wurde entfernt.`,
                        created_at: new Date().toISOString()
                    }
                ]);
            } catch (_chatErr) {}
        }
    }

    if (typeof currentModContext.onSendSignal === 'function') {
        currentModContext.onSendSignal({
            type: 'moderator-updated',
            action: 'revoke',
            host_email: hostNorm,
            moderator_email: targetNorm,
            moderators: Array.from(activeStreamModerators)
        });
    }

    renderModeratorsListInModal();
    if (typeof currentModContext.onModeratorsChanged === 'function') {
        await currentModContext.onModeratorsChanged();
    }
}

window.openModeratorManagerModal = openModeratorManagerModal;
window.closeModeratorManagerModal = closeModeratorManagerModal;
window.assignStreamModerator = assignStreamModerator;
window.revokeStreamModerator = revokeStreamModerator;