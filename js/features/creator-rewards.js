// js/features/creator-rewards.js • Vergütungs-, Partner-Level-, Cheer- & Prämien-System für Streamer (Punkt 52 & Verknüpfung Punkt 43)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { validateInputOrAlert } from './moderation.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';
import { openCreatorAnalyticsModal } from './creator-analytics.js';

const LOCAL_CLAIMS_KEY_PREFIX = 'pure_logic_creator_claims_v1_';
const LOCAL_REDEMPTIONS_KEY_PREFIX = 'pure_logic_creator_redemptions_v1_';
const SUBSCRIPTION_RANKING_POINTS = 5000;

export const CREATOR_TIERS = [
    { id: 'newcomer', minPoints: 0, label: '🎙️ Campus Newcomer', perk: 'Basis-Monetarisierung (Likes, Geschenke & Cheers)', multiplier: 1.0, color: '#94a3b8' },
    { id: 'affiliate', minPoints: 1000, label: '⚡ Campus Affiliate', perk: '+10 % Bonus auf Creator-Meilensteine & Affiliate-Status', multiplier: 1.1, color: '#818cf8' },
    { id: 'partner', minPoints: 10000, label: '🔥 Campus Partner', perk: '+25 % Meilenstein-Bonus & Partner-Prämien', multiplier: 1.25, color: '#f59e0b' },
    { id: 'legend', minPoints: 30000, label: '👑 PURE LOGIC Legend', perk: '+50 % Meilenstein-Bonus & Elite-Creator-Status', multiplier: 1.5, color: '#ec4899' }
];

const CREATOR_MILESTONES = [
    { id: 'first_stream', title: '🎬 Aller Anfang', desc: 'Starte deinen ersten eigenen Live-Stream', reward: 50, check: (s) => s.streamsCount >= 1 },
    { id: 'likes_25', title: '❤️ Publikums-Magnet', desc: 'Sammle diesen Monat mindestens 25 Stream-Likes', reward: 75, check: (s) => s.likesCount >= 25 },
    { id: 'first_gift', title: '🎁 Erster Support', desc: 'Erhalte dein erstes Geschenk oder einen Cheer', reward: 100, check: (s) => s.giftsCount >= 1 },
    { id: 'first_sub', title: '⭐ Erste Community-Basis', desc: 'Gewinne mindestens 1 aktiven Kanal-Abonnenten', reward: 250, check: (s) => s.subsCount >= 1 },
    { id: 'partner_10k', title: '🔥 Campus-Partner-Status', desc: 'Erreiche 10.000 Monatsranking-Punkte', reward: 500, check: (s) => s.monthlyRankingPoints >= 10000 }
];

const CREATOR_REWARD_SHOP = [
    { id: 'boost_stream', icon: '🚀', title: '24h Stream-Boost', desc: 'Hebt deinen nächsten Campus-Stream im Live-Tab hervor', cost: 200 },
    { id: 'gold_badge', icon: '✨', title: 'Creator-Gold-Abzeichen', desc: 'Exklusives Creator-Status-Zertifikat im Campus-Profil', cost: 400 },
    { id: 'coffee_voucher', icon: '☕', title: 'Campus-Kaffee-Gutschein', desc: 'Generiert einen Partner-Gutschein-Code für Kaffee am Campus', cost: 800 },
    { id: 'mensa_voucher', icon: '🍔', title: 'Mensa-Partner-Voucher', desc: 'Generiert einen Einlöse-Code für vergünstigte Campus-Menüs', cost: 1500 }
];

let activeCheerContext = {
    streamId: null,
    hostEmail: '',
    onUserActivity: null
};

function canUseNetwork() {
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

function getNormalizedUserEmail() {
    return String(state.currentUserEmail || '').trim().toLowerCase();
}

function getCurrentMonthKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function readLocalClaims(email) {
    try {
        const raw = localStorage.getItem(`${LOCAL_CLAIMS_KEY_PREFIX}${encodeURIComponent(email)}`);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
        return [];
    }
}

function writeLocalClaims(email, list) {
    try {
        localStorage.setItem(`${LOCAL_CLAIMS_KEY_PREFIX}${encodeURIComponent(email)}`, JSON.stringify(list));
    } catch (_e) {}
}

function readLocalRedemptions(email) {
    try {
        const raw = localStorage.getItem(`${LOCAL_REDEMPTIONS_KEY_PREFIX}${encodeURIComponent(email)}`);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_e) {
        return [];
    }
}

function writeLocalRedemptions(email, list) {
    try {
        localStorage.setItem(`${LOCAL_REDEMPTIONS_KEY_PREFIX}${encodeURIComponent(email)}`, JSON.stringify(list.slice(0, 50)));
    } catch (_e) {}
}

export function getStreamerTierInfo(monthlyPoints = 0) {
    const pts = Math.max(0, Number(monthlyPoints) || 0);
    let currentTier = CREATOR_TIERS[0];
    let nextTier = CREATOR_TIERS[1] || null;

    for (let i = 0; i < CREATOR_TIERS.length; i++) {
        if (pts >= CREATOR_TIERS[i].minPoints) {
            currentTier = CREATOR_TIERS[i];
            nextTier = CREATOR_TIERS[i + 1] || null;
        }
    }

    const progressPct = nextTier
        ? Math.min(100, Math.max(4, Math.round(((pts - currentTier.minPoints) / Math.max(1, nextTier.minPoints - currentTier.minPoints)) * 100)))
        : 100;

    return {
        currentTier,
        nextTier,
        progressPct,
        pointsToNext: nextTier ? Math.max(0, nextTier.minPoints - pts) : 0
    };
}

async function fetchCreatorStatsForUser(email) {
    const normEmail = String(email || '').trim().toLowerCase();
    const fallback = {
        email: normEmail,
        walletBalance: 0,
        streamsCount: 0,
        likesCount: 0,
        giftsCount: 0,
        giftPointsEarned: 0,
        subsCount: 0,
        subsRankingPoints: 0,
        monthlyRankingPoints: 0,
        claimedMilestones: readLocalClaims(normEmail),
        redemptions: readLocalRedemptions(normEmail),
        offline: !canUseNetwork()
    };

    if (!normEmail || !canUseNetwork()) return fallback;

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const monthStartIso = monthStart.toISOString();

    try {
        const [{ data: userRow }, { data: myStreams }, { data: mySubs }] = await Promise.all([
            _supabase.from('users').select('logic_score').eq('email', normEmail).maybeSingle(),
            _supabase.from('live_streams').select('id, likes_count, created_at').eq('host_email', normEmail).gte('created_at', monthStartIso),
            _supabase.from('channel_subscriptions').select('subscriber_email, monthly_points, expires_at').eq('creator_email', normEmail)
        ]);

        const streams = Array.isArray(myStreams) ? myStreams : [];
        const streamIds = streams.map((s) => String(s.id)).filter(Boolean);
        let likesCount = 0;
        streams.forEach((s) => { likesCount += Math.max(0, Number(s.likes_count) || 0); });

        let giftsCount = 0;
        let giftPointsEarned = 0;
        if (streamIds.length > 0) {
            const { data: giftMsgs } = await _supabase
                .from('live_chat_messages')
                .select('message_text')
                .in('stream_id', streamIds)
                .gte('created_at', monthStartIso)
                .or('message_text.ilike.%🎁%GESENDET%,message_text.ilike.%💸%CHEER%');

            (giftMsgs || []).forEach((m) => {
                const match = String(m.message_text || '').match(/\((\d+)\s*P\)/i);
                const amount = match ? Math.max(0, parseInt(match[1], 10) || 0) : 0;
                giftsCount += 1;
                giftPointsEarned += amount * 2;
            });
        }

        const nowMs = now.getTime();
        const activeSubs = (mySubs || []).filter((s) => !s.expires_at || new Date(s.expires_at).getTime() > nowMs);
        const subsCount = activeSubs.length;
        const subsRankingPoints = subsCount * SUBSCRIPTION_RANKING_POINTS;
        const monthlyRankingPoints = likesCount + giftPointsEarned + subsRankingPoints;

        let claimedMilestones = readLocalClaims(normEmail);
        try {
            const { data: claimRows } = await _supabase
                .from('creator_milestone_claims')
                .select('milestone_key')
                .eq('creator_email', normEmail)
                .eq('month_key', getCurrentMonthKey());
            if (Array.isArray(claimRows)) {
                claimedMilestones = Array.from(new Set([...claimedMilestones, ...claimRows.map((r) => r.milestone_key)]));
                writeLocalClaims(normEmail, claimedMilestones);
            }
        } catch (_e) {}

        let redemptions = readLocalRedemptions(normEmail);
        try {
            const { data: redRows } = await _supabase
                .from('creator_reward_redemptions')
                .select('*')
                .eq('creator_email', normEmail)
                .order('created_at', { ascending: false })
                .limit(20);
            if (Array.isArray(redRows) && redRows.length > 0) {
                redemptions = redRows;
                writeLocalRedemptions(normEmail, redemptions);
            }
        } catch (_e) {}

        return {
            email: normEmail,
            walletBalance: Number(userRow?.logic_score) || 0,
            streamsCount: streams.length,
            likesCount,
            giftsCount,
            giftPointsEarned,
            subsCount,
            subsRankingPoints,
            monthlyRankingPoints,
            claimedMilestones,
            redemptions,
            offline: false
        };
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
        return { ...fallback, offline: true };
    }
}

function ensureCreatorStudioModal() {
    let modal = document.getElementById('creator-studio-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'creator-studio-modal';
    modal.className = 'hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'creator-studio-title');
    modal.style.cssText = 'position: fixed; inset: 0; background: rgba(7, 11, 20, 0.92); z-index: 30050; display: flex; align-items: center; justify-content: center; padding: 14px; backdrop-filter: blur(8px);';

    modal.innerHTML = `
        <div class="container-box" style="width: 100%; max-width: 560px; max-height: 88vh; display: flex; flex-direction: column; overflow: hidden; border: 1px solid rgba(245, 158, 11, 0.45); box-shadow: 0 24px 60px rgba(0,0,0,0.85);">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 10px; flex-shrink: 0;">
                <div>
                    <h3 id="creator-studio-title" style="font-size: 17px; font-weight: 900; color: #f59e0b; margin: 0;">💎 Creator-Studio & Vergütung</h3>
                    <div style="font-size: 11px; color: var(--text-muted);">Partner-Level, Einnahmen, Quests & Campus-Prämien</div>
                </div>
                <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
                    <button type="button" id="creator-studio-analytics-btn" class="btn btn-secondary btn-sm" style="font-weight: 800; font-size: 11px;">📊 Statistiken</button>
                    <button type="button" onclick="closeCreatorStudioModal()" aria-label="Creator-Studio schließen" style="background: rgba(255,255,255,0.08); border: 1px solid var(--border); color: var(--text); width: 32px; height: 32px; border-radius: 50%; cursor: pointer; font-weight: 900;">✕</button>
                </div>
            </div>
            <div id="creator-studio-body" style="flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding-right: 2px;">
                <p style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 20px;">Lade Creator-Statistiken...</p>
            </div>
        </div>
    `;

    const analyticsBtn = modal.querySelector('#creator-studio-analytics-btn');
    if (analyticsBtn) {
        analyticsBtn.addEventListener('click', () => {
            closeCreatorStudioModal();
            openCreatorAnalyticsModal();
        });
    }

    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeCreatorStudioModal();
    });
    document.body.appendChild(modal);
    return modal;
}

async function renderCreatorStudioContent() {
    const body = document.getElementById('creator-studio-body');
    if (!body) return;

    const myEmail = getNormalizedUserEmail();
    if (!myEmail) {
        body.innerHTML = '<p style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 20px;">Bitte logge dich ein, um dein Creator-Studio zu öffnen.</p>';
        return;
    }

    body.innerHTML = '<p style="font-size: 12px; color: var(--text-muted); text-align: center; padding: 20px;">Berechne Einnahmen & Partner-Status...</p>';
    const stats = await fetchCreatorStatsForUser(myEmail);
    const tierInfo = getStreamerTierInfo(stats.monthlyRankingPoints);
    const tier = tierInfo.currentTier;

    body.innerHTML = `
        ${stats.offline ? `<div class="offline-fallback-box" style="margin: 0;"><div class="offline-fallback-title">📡 Offline-Ansicht</div><div class="offline-fallback-desc">Du bist aktuell offline. Einlösen von Boni und Prämien benötigt Internetverbindung.</div></div>` : ''}

        <button type="button" onclick="closeCreatorStudioModal(); if(window.openCreatorAnalyticsModal) window.openCreatorAnalyticsModal();" style="width: 100%; text-align: left; background: linear-gradient(135deg, rgba(99, 102, 241, 0.2), rgba(236, 72, 153, 0.18)); border: 1px solid rgba(129, 140, 248, 0.45); border-radius: 12px; padding: 11px 14px; cursor: pointer; display: flex; align-items: center; justify-content: space-between; gap: 10px;">
            <div>
                <div style="font-size: 13px; font-weight: 900; color: var(--text);">📊 Statistiken-Dashboard (Aufrufe über Zeit)</div>
                <div style="font-size: 11px; color: var(--text-muted); margin-top: 2px;">Tägliche Aufrufe, Trend-Vergleich, Engagement-Rate & Top-Inhalte ansehen</div>
            </div>
            <span style="font-size: 14px; font-weight: 900; color: var(--primary-text);">→</span>
        </button>

        <div style="background: linear-gradient(135deg, rgba(99,102,241,0.16), rgba(245,158,11,0.14)); border: 1px solid rgba(245,158,11,0.45); border-radius: 14px; padding: 14px;">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
                <div>
                    <div style="font-size: 10px; font-weight: 800; color: var(--text-muted); text-transform: uppercase;">Aktuelles Partner-Level</div>
                    <div style="font-size: 15px; font-weight: 900; color: ${tier.color}; margin-top: 2px;">${tier.label}</div>
                </div>
                <div style="text-align: right;">
                    <div style="font-size: 10px; font-weight: 700; color: var(--text-muted);">Dein Guthaben</div>
                    <div style="font-size: 16px; font-weight: 900; color: #f59e0b;">⚡ ${stats.walletBalance.toLocaleString('de-AT')} P</div>
                </div>
            </div>
            <div style="font-size: 11px; color: var(--text-muted); margin-top: 6px;">${escapeHtml(tier.perk)}</div>
            <div style="width: 100%; height: 8px; background: rgba(255,255,255,0.08); border-radius: 999px; overflow: hidden; margin: 10px 0 6px 0;">
                <div style="width: ${tierInfo.progressPct}%; height: 100%; background: linear-gradient(90deg, #6366f1, #f59e0b); border-radius: 999px;"></div>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: 10px; color: var(--text-muted); font-weight: 700;">
                <span>Monatswertung: ${stats.monthlyRankingPoints.toLocaleString('de-AT')} P</span>
                <span>${tierInfo.nextTier ? `Noch ${tierInfo.pointsToNext.toLocaleString('de-AT')} P bis ${tierInfo.nextTier.label}` : 'Höchstes Level erreicht! 🏆'}</span>
            </div>
        </div>

        <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px;">
            <div style="background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 12px; padding: 10px;">
                <div style="font-size: 10px; color: var(--text-muted); font-weight: 700;">⭐ Aktive Abos</div>
                <div style="font-size: 15px; font-weight: 900; color: var(--text); margin-top: 2px;">${stats.subsCount}</div>
                <div style="font-size: 10px; color: #818cf8;">+${stats.subsRankingPoints.toLocaleString('de-AT')} Ranking-P</div>
            </div>
            <div style="background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 12px; padding: 10px;">
                <div style="font-size: 10px; color: var(--text-muted); font-weight: 700;">🎁 Geschenke & Cheers</div>
                <div style="font-size: 15px; font-weight: 900; color: var(--text); margin-top: 2px;">${stats.giftsCount}</div>
                <div style="font-size: 10px; color: #ec4899;">2× = +${stats.giftPointsEarned.toLocaleString('de-AT')} P</div>
            </div>
            <div style="background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 12px; padding: 10px;">
                <div style="font-size: 10px; color: var(--text-muted); font-weight: 700;">❤️ Stream-Likes (Monat)</div>
                <div style="font-size: 15px; font-weight: 900; color: var(--text); margin-top: 2px;">${stats.likesCount}</div>
            </div>
            <div style="background: var(--surface-subtle); border: 1px solid var(--border); border-radius: 12px; padding: 10px;">
                <div style="font-size: 10px; color: var(--text-muted); font-weight: 700;">📡 Eigene Streams</div>
                <div style="font-size: 15px; font-weight: 900; color: var(--text); margin-top: 2px;">${stats.streamsCount}</div>
            </div>
        </div>

        <div>
            <h4 style="font-size: 13px; font-weight: 900; color: var(--text); margin: 0 0 8px 0;">🎯 Streamer-Meilensteine (Monats-Quests)</h4>
            <div style="display: flex; flex-direction: column; gap: 6px;">
                ${CREATOR_MILESTONES.map((m) => {
                    const completed = m.check(stats);
                    const claimed = stats.claimedMilestones.includes(m.id);
                    const finalReward = Math.round(m.reward * tier.multiplier);
                    return `
                        <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 11px; border-radius: 10px; background: var(--surface-subtle); border: 1px solid ${claimed ? 'rgba(16,185,129,0.4)' : completed ? 'rgba(245,158,11,0.5)' : 'var(--border)'};">
                            <div style="min-width: 0;">
                                <div style="font-size: 12px; font-weight: 800; color: var(--text);">${escapeHtml(m.title)}</div>
                                <div style="font-size: 10px; color: var(--text-muted);">${escapeHtml(m.desc)}</div>
                            </div>
                            ${claimed
                                ? `<span style="font-size: 10px; font-weight: 900; color: #10b981; white-space: nowrap;">✓ Eingelöst</span>`
                                : completed
                                    ? `<button type="button" onclick="claimCreatorMilestone('${m.id}')" style="background: linear-gradient(135deg, #f59e0b, #ec4899); border: none; color: #fff; font-size: 10px; font-weight: 900; padding: 6px 10px; border-radius: 8px; cursor: pointer; white-space: nowrap;">+${finalReward} P holen 🎁</button>`
                                    : `<span style="font-size: 10px; font-weight: 800; color: var(--text-muted); white-space: nowrap;">+${finalReward} P</span>`
                            }
                        </div>
                    `;
                }).join('')}
            </div>
        </div>

        <div>
            <h4 style="font-size: 13px; font-weight: 900; color: var(--text); margin: 0 0 8px 0;">🛍️ Campus-Prämien & Vergütung einlösen</h4>
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px;">
                ${CREATOR_REWARD_SHOP.map((item) => {
                    const canAfford = stats.walletBalance >= item.cost;
                    return `
                        <div style="padding: 10px 12px; border-radius: 12px; background: var(--surface-subtle); border: 1px solid var(--border); display: flex; flex-direction: column; justify-content: space-between; gap: 8px;">
                            <div>
                                <div style="font-size: 13px; font-weight: 800; color: var(--text);">${item.icon} ${escapeHtml(item.title)}</div>
                                <div style="font-size: 10px; color: var(--text-muted); margin-top: 2px; line-height: 1.35;">${escapeHtml(item.desc)}</div>
                            </div>
                            <button type="button" onclick="redeemCreatorReward('${item.id}')" ${canAfford ? '' : 'disabled'} style="width: 100%; padding: 7px 10px; border-radius: 8px; border: none; background: ${canAfford ? 'var(--gradient-main)' : 'rgba(148,163,184,0.2)'}; color: ${canAfford ? '#fff' : 'var(--text-muted)'}; font-size: 11px; font-weight: 900; cursor: ${canAfford ? 'pointer' : 'not-allowed'};">
                                Einlösen (${item.cost} P)
                            </button>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>

        ${stats.redemptions.length > 0 ? `
            <div>
                <h4 style="font-size: 12px; font-weight: 800; color: var(--text-muted); margin: 0 0 6px 0;">🎟️ Deine eingelösten Prämien-Codes:</h4>
                <div style="display: flex; flex-direction: column; gap: 5px;">
                    ${stats.redemptions.slice(0, 5).map((r) => `
                        <div style="display: flex; justify-content: space-between; align-items: center; padding: 7px 10px; border-radius: 8px; background: rgba(16,185,129,0.1); border: 1px solid rgba(16,185,129,0.3); font-size: 11px;">
                            <strong style="color: var(--text);">${escapeHtml(r.reward_title)}</strong>
                            <code style="color: #34d399; font-weight: 900;">${escapeHtml(r.voucher_code)}</code>
                        </div>
                    `).join('')}
                </div>
            </div>
        ` : ''}
    `;
}

export async function openCreatorStudioModal() {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich ein, um das Creator-Studio zu nutzen.');
        return;
    }
    const modal = ensureCreatorStudioModal();
    modal.classList.remove('hidden');
    await renderCreatorStudioContent();
}

export function closeCreatorStudioModal() {
    document.getElementById('creator-studio-modal')?.classList.add('hidden');
}

export async function claimCreatorMilestone(milestoneId) {
    const myEmail = getNormalizedUserEmail();
    if (!myEmail) return;
    if (!canUseNetwork()) {
        renderOfflineBanner(true);
        alert('Keine Internetverbindung. Meilenstein-Bonus kann aktuell nicht gutgeschrieben werden.');
        return;
    }

    const milestone = CREATOR_MILESTONES.find((m) => m.id === milestoneId);
    if (!milestone) return;

    const stats = await fetchCreatorStatsForUser(myEmail);
    if (stats.claimedMilestones.includes(milestoneId)) {
        alert('Diesen Meilenstein hast du diesen Monat bereits eingelöst.');
        return;
    }
    if (!milestone.check(stats)) {
        alert('Die Voraussetzungen für diesen Meilenstein sind noch nicht erfüllt.');
        return;
    }

    const tierInfo = getStreamerTierInfo(stats.monthlyRankingPoints);
    const rewardPoints = Math.round(milestone.reward * tierInfo.currentTier.multiplier);
    const nextBalance = stats.walletBalance + rewardPoints;

    try {
        const { error: updErr } = await _supabase
            .from('users')
            .update({ logic_score: nextBalance })
            .eq('email', myEmail);
        if (updErr) throw updErr;

        const scoreBadge = document.getElementById('score');
        if (scoreBadge) scoreBadge.textContent = `${nextBalance} P`;
        const pointsPageBadge = document.getElementById('points-page-score-badge');
        if (pointsPageBadge) pointsPageBadge.textContent = `${nextBalance} P`;

        const updatedClaims = Array.from(new Set([...stats.claimedMilestones, milestoneId]));
        writeLocalClaims(myEmail, updatedClaims);

        try {
            await _supabase.from('creator_milestone_claims').insert([{
                id: crypto.randomUUID(),
                creator_email: myEmail,
                milestone_key: milestoneId,
                month_key: getCurrentMonthKey(),
                points_awarded: rewardPoints,
                created_at: new Date().toISOString()
            }]);
        } catch (_e) {}

        alert(`🎉 Meilenstein „${milestone.title}“ eingelöst! +${rewardPoints} P gutgeschrieben.`);
        await renderCreatorStudioContent();
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
        alert('Fehler beim Einlösen des Meilensteins: ' + (err?.message || 'Unbekannter Fehler'));
    }
}

export async function redeemCreatorReward(rewardId) {
    const myEmail = getNormalizedUserEmail();
    if (!myEmail) return;
    if (!canUseNetwork()) {
        renderOfflineBanner(true);
        alert('Keine Internetverbindung. Prämien können nur online eingelöst werden.');
        return;
    }

    const reward = CREATOR_REWARD_SHOP.find((r) => r.id === rewardId);
    if (!reward) return;

    const { data: userRow, error: userErr } = await _supabase
        .from('users')
        .select('logic_score')
        .eq('email', myEmail)
        .maybeSingle();

    const currentBalance = Number(userRow?.logic_score) || 0;
    if (userErr || currentBalance < reward.cost) {
        alert(`Nicht genügend Punkte! Für „${reward.title}“ benötigst du ${reward.cost} P.`);
        return;
    }

    if (!confirm(`Möchtest du „${reward.title}“ für ${reward.cost} P einlösen?`)) return;

    const nextBalance = currentBalance - reward.cost;
    const voucherCode = `PL-${reward.id.slice(0, 3).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

    try {
        const { error: updErr } = await _supabase
            .from('users')
            .update({ logic_score: nextBalance })
            .eq('email', myEmail);
        if (updErr) throw updErr;

        const scoreBadge = document.getElementById('score');
        if (scoreBadge) scoreBadge.textContent = `${nextBalance} P`;
        const pointsPageBadge = document.getElementById('points-page-score-badge');
        if (pointsPageBadge) pointsPageBadge.textContent = `${nextBalance} P`;

        const redemptionEntry = {
            id: crypto.randomUUID(),
            creator_email: myEmail,
            reward_key: reward.id,
            reward_title: reward.title,
            cost_points: reward.cost,
            voucher_code: voucherCode,
            created_at: new Date().toISOString()
        };

        const existingRedemptions = readLocalRedemptions(myEmail);
        writeLocalRedemptions(myEmail, [redemptionEntry, ...existingRedemptions]);

        try {
            await _supabase.from('creator_reward_redemptions').insert([redemptionEntry]);
        } catch (_e) {}

        alert(`🎁 Prämie eingelöst!\nDein Code lautet: ${voucherCode}`);
        await renderCreatorStudioContent();
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
        alert('Fehler beim Einlösen der Prämie: ' + (err?.message || 'Unbekannter Fehler'));
    }
}

export function openCheerTipModal(streamId, hostEmail, onUserActivity = null) {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich ein, um den Streamer mit einem Cheer zu unterstützen.');
        return;
    }
    if (hostEmail && state.currentUserEmail.toLowerCase() === hostEmail.toLowerCase()) {
        alert('Du kannst dir selbst keinen Cheer senden! 😉');
        return;
    }
    activeCheerContext = { streamId, hostEmail, onUserActivity };

    let modal = document.getElementById('stream-cheer-tip-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'stream-cheer-tip-modal';
        modal.className = 'hidden';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.style.cssText = 'position: fixed; inset: 0; background: rgba(7, 11, 20, 0.9); z-index: 30060; display: flex; align-items: center; justify-content: center; padding: 14px; backdrop-filter: blur(6px);';
        modal.innerHTML = `
            <div class="container-box" style="width: 100%; max-width: 420px; border: 1px solid rgba(236, 72, 153, 0.55);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                    <h3 style="font-size: 16px; font-weight: 900; color: #ec4899; margin: 0;">💸 Streamer unterstützen (Cheer)</h3>
                    <button type="button" onclick="closeCheerTipModal()" aria-label="Cheer-Fenster schließen" style="background: rgba(255,255,255,0.08); border: 1px solid var(--border); color: var(--text); width: 30px; height: 30px; border-radius: 50%; cursor: pointer; font-weight: 900;">✕</button>
                </div>
                <p style="font-size: 11px; color: var(--text-muted); margin-bottom: 10px; line-height: 1.4;">
                    Sende individuelle Campus-Coins mit persönlicher Nachricht. Der Streamer erhält <strong>100 % der Coins + doppelte Monatsranking-Punkte (2×)</strong>!
                </p>
                <div style="display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 10px;">
                    <button type="button" onclick="document.getElementById('cheer-amount-input').value='25'" class="btn btn-secondary btn-sm">25 P</button>
                    <button type="button" onclick="document.getElementById('cheer-amount-input').value='50'" class="btn btn-secondary btn-sm">50 P</button>
                    <button type="button" onclick="document.getElementById('cheer-amount-input').value='100'" class="btn btn-secondary btn-sm">100 P</button>
                    <button type="button" onclick="document.getElementById('cheer-amount-input').value='250'" class="btn btn-secondary btn-sm">250 P</button>
                </div>
                <label for="cheer-amount-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Coin-Betrag (10 – 5.000 P):</label>
                <input type="number" id="cheer-amount-input" min="10" max="5000" value="50" style="margin-bottom: 10px;">
                <label for="cheer-message-input" style="font-size: 11px; font-weight: 700; color: var(--text-muted); display: block; margin-bottom: 4px;">Persönliche Cheer-Nachricht (optional):</label>
                <input type="text" id="cheer-message-input" placeholder="z. B. Mega Stream, danke für die Tipps!" maxlength="120" style="margin-bottom: 12px;">
                <div style="display: flex; gap: 8px;">
                    <button type="button" onclick="submitStreamerCheerTip()" class="btn" style="margin-top: 0; background: linear-gradient(135deg, #ec4899, #8b5cf6); font-weight: 900;">💸 Cheer senden</button>
                    <button type="button" onclick="closeCheerTipModal()" class="btn btn-secondary" style="margin-top: 0; width: auto;">Abbrechen</button>
                </div>
            </div>
        `;
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeCheerTipModal();
        });
        document.body.appendChild(modal);
    }

    const msgInput = document.getElementById('cheer-message-input');
    if (msgInput) msgInput.value = '';
    modal.classList.remove('hidden');
}

export function closeCheerTipModal() {
    document.getElementById('stream-cheer-tip-modal')?.classList.add('hidden');
}

export async function submitStreamerCheerTip() {
    if (typeof activeCheerContext.onUserActivity === 'function') {
        activeCheerContext.onUserActivity();
    }
    if (!canUseNetwork()) {
        renderOfflineBanner(true);
        alert('Keine Internetverbindung. Cheer kann aktuell nicht gesendet werden.');
        return;
    }

    const myEmail = getNormalizedUserEmail();
    const amount = parseInt(document.getElementById('cheer-amount-input')?.value || '0', 10);
    const note = document.getElementById('cheer-message-input')?.value.trim() || '';

    if (!Number.isFinite(amount) || amount < 10 || amount > 5000) {
        alert('Bitte wähle einen Betrag zwischen 10 und 5.000 P.');
        return;
    }
    if (note && !validateInputOrAlert(note)) return;

    try {
        const { data: myData, error: myErr } = await _supabase
            .from('users')
            .select('logic_score')
            .eq('email', myEmail)
            .single();

        if (myErr || !myData || (myData.logic_score || 0) < amount) {
            alert(`Du hast nicht genügend Campus-Punkte! Dieser Cheer kostet ${amount} P.`);
            return;
        }

        const newMyScore = myData.logic_score - amount;
        await _supabase.from('users').update({ logic_score: newMyScore }).eq('email', myEmail);
        const scoreBadge = document.getElementById('score');
        if (scoreBadge) scoreBadge.textContent = `${newMyScore} P`;
        const pointsPageBadge = document.getElementById('points-page-score-badge');
        if (pointsPageBadge) pointsPageBadge.textContent = `${newMyScore} P`;

        if (activeCheerContext.hostEmail) {
            const { data: hostData } = await _supabase
                .from('users')
                .select('logic_score')
                .eq('email', activeCheerContext.hostEmail)
                .maybeSingle();
            if (hostData) {
                const nextHostScore = (Number(hostData.logic_score) || 0) + amount * 2;
                await _supabase.from('users').update({ logic_score: nextHostScore }).eq('email', activeCheerContext.hostEmail);
            }
        }

        const noteSuffix = note ? ` — „${escapeHtml(note)}“` : '';
        const cheerText = `💸 CHEER (${amount} P) AN DEN STREAMER!${noteSuffix}`;

        if (typeof window.playLiveGiftAnimation === 'function') {
            window.playLiveGiftAnimation(`🎁 HAT ${amount} P CHEER 💸 GESENDET!`, myEmail);
        }

        if (activeCheerContext.streamId) {
            await _supabase.from('live_chat_messages').insert([{
                id: crypto.randomUUID(),
                stream_id: activeCheerContext.streamId,
                sender_email: state.currentUserEmail,
                message_text: cheerText,
                created_at: new Date().toISOString()
            }]);
        }

        closeCheerTipModal();
    } catch (err) {
        if (isNetworkError(err)) renderOfflineBanner(true);
        alert('Fehler beim Senden des Cheers: ' + (err?.message || 'Unbekannter Fehler'));
    }
}

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!document.getElementById('creator-studio-modal')?.classList.contains('hidden')) {
        closeCreatorStudioModal();
    } else if (!document.getElementById('stream-cheer-tip-modal')?.classList.contains('hidden')) {
        closeCheerTipModal();
    }
});

window.openCreatorStudioModal = openCreatorStudioModal;
window.closeCreatorStudioModal = closeCreatorStudioModal;
window.claimCreatorMilestone = claimCreatorMilestone;
window.redeemCreatorReward = redeemCreatorReward;
window.openCheerTipModal = openCheerTipModal;
window.closeCheerTipModal = closeCheerTipModal;
window.submitStreamerCheerTip = submitStreamerCheerTip;