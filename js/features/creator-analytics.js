// js/features/creator-analytics.js • Statistiken-Dashboard für Content Creators (Aufrufe über Zeit, Punkt 43)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';

const ANALYTICS_CACHE_PREFIX = 'pure_logic_creator_analytics_v1_';
const ALLOWED_RANGES = [7, 30, 90];
const ALLOWED_METRICS = ['all', 'posts', 'live', 'engagement'];

let activeRangeDays = 30;
let activeMetric = 'all';
let selectedDayKey = null;
let cachedDataset = null;
let lastFocusedBeforeAnalytics = null;

function isOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function getNormalizedEmail() {
    return String(state.currentUserEmail || '').trim().toLowerCase();
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function toLocalDayKey(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function formatDayShort(dayKey) {
    if (!dayKey) return '';
    const parts = dayKey.split('-');
    if (parts.length !== 3) return dayKey;
    return `${parts[2]}.${parts[1]}.`;
}

function formatDayLong(dayKey) {
    if (!dayKey) return '';
    const d = new Date(`${dayKey}T12:00:00`);
    if (Number.isNaN(d.getTime())) return dayKey;
    return d.toLocaleDateString('de-AT', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });
}

function readCachedAnalytics(email) {
    try {
        const raw = localStorage.getItem(`${ANALYTICS_CACHE_PREFIX}${encodeURIComponent(email)}`);
        return raw ? JSON.parse(raw) : null;
    } catch (_e) {
        return null;
    }
}

function writeCachedAnalytics(email, data) {
    try {
        if (!email || !data) return;
        localStorage.setItem(`${ANALYTICS_CACHE_PREFIX}${encodeURIComponent(email)}`, JSON.stringify(data));
    } catch (_e) {}
}

function buildDailySkeleton(totalDays) {
    const days = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    for (let offset = totalDays - 1; offset >= 0; offset--) {
        const d = new Date(today.getTime());
        d.setDate(today.getDate() - offset);
        const key = toLocalDayKey(d);
        days.push({
            dayKey: key,
            label: formatDayShort(key),
            postViews: 0,
            liveViews: 0,
            totalViews: 0,
            engagement: 0,
            newFollowers: 0
        });
    }
    return days;
}

async function fetchRawCreatorAnalytics(email) {
    const normEmail = String(email || '').trim().toLowerCase();
    if (!normEmail) return null;

    if (!isOnline()) {
        const cached = readCachedAnalytics(normEmail);
        return cached ? { ...cached, offline: true } : { emptyOffline: true, offline: true };
    }

    try {
        const [postsRes, streamsRes, followersRes, viewEventsRes] = await Promise.all([
            _supabase
                .from('media_posts')
                .select('id, caption, media_url, media_type, views, liked_by, created_at')
                .ilike('author_email', normEmail)
                .order('created_at', { ascending: false })
                .limit(200),
            _supabase
                .from('live_streams')
                .select('id, title, category, viewers_count, likes_count, created_at')
                .ilike('host_email', normEmail)
                .order('created_at', { ascending: false })
                .limit(100),
            _supabase
                .from('follows')
                .select('follower_email, created_at')
                .ilike('following_email', normEmail),
            _supabase
                .from('creator_view_events')
                .select('content_type, content_id, viewed_at')
                .ilike('author_email', normEmail)
                .order('viewed_at', { ascending: false })
                .limit(5000)
                .then((res) => res)
                .catch(() => ({ data: [], error: null }))
        ]);

        if (postsRes.error && isNetworkError(postsRes.error)) throw postsRes.error;
        if (streamsRes.error && isNetworkError(streamsRes.error)) throw streamsRes.error;

        const posts = Array.isArray(postsRes.data) ? postsRes.data : [];
        const streams = Array.isArray(streamsRes.data) ? streamsRes.data : [];
        const followers = Array.isArray(followersRes.data) ? followersRes.data : [];
        const viewEvents = !viewEventsRes?.error && Array.isArray(viewEventsRes?.data)
            ? viewEventsRes.data
            : [];

        let comments = [];
        const postIds = posts.map((p) => p.id).filter(Boolean);
        if (postIds.length > 0) {
            try {
                const { data: commentsData } = await _supabase
                    .from('comments')
                    .select('id, post_id, created_at')
                    .in('post_id', postIds)
                    .limit(2000);
                if (Array.isArray(commentsData)) comments = commentsData;
            } catch (_cErr) {}
        }

        const payload = {
            email: normEmail,
            fetchedAt: new Date().toISOString(),
            posts,
            streams,
            comments,
            followers,
            viewEvents,
            offline: false
        };

        writeCachedAnalytics(normEmail, payload);
        return payload;
    } catch (err) {
        if (isNetworkError(err)) {
            renderOfflineBanner(true);
            const cached = readCachedAnalytics(normEmail);
            if (cached) return { ...cached, offline: true };
            return { emptyOffline: true, offline: true };
        }
        throw err;
    }
}

function buildAggregatedAnalytics(rawData, rangeDays) {
    const safeDays = ALLOWED_RANGES.includes(Number(rangeDays)) ? Number(rangeDays) : 30;
    const allDays = buildDailySkeleton(safeDays * 2);
    const dayMap = new Map();
    allDays.forEach((d) => dayMap.set(d.dayKey, d));

    const posts = Array.isArray(rawData?.posts) ? rawData.posts : [];
    const streams = Array.isArray(rawData?.streams) ? rawData.streams : [];
    const comments = Array.isArray(rawData?.comments) ? rawData.comments : [];
    const followers = Array.isArray(rawData?.followers) ? rawData.followers : [];
    const viewEvents = Array.isArray(rawData?.viewEvents) ? rawData.viewEvents : [];

    const trackedViewsByContent = new Map();
    let hasViewEvents = false;

    viewEvents.forEach((ev) => {
        const key = `${ev.content_type || 'post'}:${String(ev.content_id || '')}`;
        trackedViewsByContent.set(key, (trackedViewsByContent.get(key) || 0) + 1);
        const dayKey = toLocalDayKey(ev.viewed_at);
        const bucket = dayMap.get(dayKey);
        if (bucket) {
            hasViewEvents = true;
            if (ev.content_type === 'live') {
                bucket.liveViews += 1;
            } else {
                bucket.postViews += 1;
            }
        }
    });

    const commentsByPostId = new Map();
    comments.forEach((c) => {
        const pId = String(c.post_id || '');
        commentsByPostId.set(pId, (commentsByPostId.get(pId) || 0) + 1);
        const bucket = dayMap.get(toLocalDayKey(c.created_at));
        if (bucket) {
            bucket.engagement += 1;
        }
    });

    let allTimePostViews = 0;
    let allTimePostLikes = 0;
    let allTimeComments = comments.length;

    const enrichedPosts = posts.map((post) => {
        const views = Math.max(0, Number(post.views) || 0);
        const likes = Array.isArray(post.liked_by) ? post.liked_by.length : 0;
        const postComments = commentsByPostId.get(String(post.id)) || 0;
        allTimePostViews += views;
        allTimePostLikes += likes;

        const trackedCount = trackedViewsByContent.get(`post:${String(post.id)}`) || 0;
        const untrackedViews = Math.max(0, views - trackedCount);
        const createdDay = toLocalDayKey(post.created_at);
        const bucket = dayMap.get(createdDay);
        if (bucket) {
            bucket.postViews += untrackedViews;
            bucket.engagement += likes;
        }

        return {
            ...post,
            viewsCount: views,
            likesCount: likes,
            commentsCount: postComments,
            engagementScore: likes + postComments
        };
    });

    let allTimeLiveViews = 0;
    let allTimeLiveLikes = 0;

    const enrichedStreams = streams.map((stream) => {
        const viewers = Math.max(0, Number(stream.viewers_count) || 0);
        const likes = Math.max(0, Number(stream.likes_count) || 0);
        allTimeLiveViews += viewers;
        allTimeLiveLikes += likes;

        const trackedCount = trackedViewsByContent.get(`live:${String(stream.id)}`) || 0;
        const untrackedViews = Math.max(0, viewers - trackedCount);
        const createdDay = toLocalDayKey(stream.created_at);
        const bucket = dayMap.get(createdDay);
        if (bucket) {
            bucket.liveViews += untrackedViews;
            bucket.engagement += likes;
        }

        return {
            ...stream,
            viewersCount: viewers,
            likesCount: likes
        };
    });

    followers.forEach((f) => {
        const bucket = dayMap.get(toLocalDayKey(f.created_at));
        if (bucket) bucket.newFollowers += 1;
    });

    allDays.forEach((d) => {
        d.totalViews = d.postViews + d.liveViews;
    });

    const previousDays = allDays.slice(0, safeDays);
    const currentDays = allDays.slice(safeDays);

    const sumMetric = (arr, field) => arr.reduce((acc, item) => acc + (Number(item[field]) || 0), 0);

    const periodPostViews = sumMetric(currentDays, 'postViews');
    const periodLiveViews = sumMetric(currentDays, 'liveViews');
    const periodTotalViews = periodPostViews + periodLiveViews;
    const periodEngagement = sumMetric(currentDays, 'engagement');
    const periodFollowers = sumMetric(currentDays, 'newFollowers');

    const prevTotalViews = sumMetric(previousDays, 'totalViews');
    let viewsTrendPct = null;
    if (prevTotalViews > 0) {
        viewsTrendPct = Math.round(((periodTotalViews - prevTotalViews) / prevTotalViews) * 100);
    } else if (periodTotalViews > 0) {
        viewsTrendPct = 100;
    }

    const avgViewsPerDay = Math.round((periodTotalViews / Math.max(1, currentDays.length)) * 10) / 10;

    let peakDay = currentDays[0] || null;
    currentDays.forEach((d) => {
        if (!peakDay || d.totalViews > peakDay.totalViews) {
            peakDay = d;
        }
    });

    const allTimeViews = allTimePostViews + allTimeLiveViews;
    const allTimeLikes = allTimePostLikes + allTimeLiveLikes;
    const allTimeInteractions = allTimeLikes + allTimeComments;
    const engagementRate = allTimeViews > 0
        ? Math.min(100, Math.round((allTimeInteractions / allTimeViews) * 1000) / 10)
        : 0;

    const topPosts = [...enrichedPosts]
        .sort((a, b) => (b.viewsCount - a.viewsCount) || (b.engagementScore - a.engagementScore))
        .slice(0, 5);

    const topStreams = [...enrichedStreams]
        .sort((a, b) => (b.viewersCount - a.viewersCount) || (b.likesCount - a.likesCount))
        .slice(0, 3);

    return {
        rangeDays: safeDays,
        days: currentDays,
        hasViewEvents,
        offline: Boolean(rawData?.offline),
        fetchedAt: rawData?.fetchedAt || null,
        kpis: {
            periodTotalViews,
            periodPostViews,
            periodLiveViews,
            periodEngagement,
            periodFollowers,
            viewsTrendPct,
            avgViewsPerDay,
            peakDay,
            allTimeViews,
            allTimePostViews,
            allTimeLiveViews,
            allTimeLikes,
            allTimeComments,
            totalFollowers: followers.length,
            engagementRate,
            totalPostsCount: posts.length,
            totalStreamsCount: streams.length
        },
        topPosts,
        topStreams
    };
}

function getMetricValue(dayEntry, metricKey) {
    if (!dayEntry) return 0;
    if (metricKey === 'posts') return dayEntry.postViews || 0;
    if (metricKey === 'live') return dayEntry.liveViews || 0;
    if (metricKey === 'engagement') return dayEntry.engagement || 0;
    return dayEntry.totalViews || 0;
}

function getMetricLabel(metricKey) {
    if (metricKey === 'posts') return 'Feed-Aufrufe';
    if (metricKey === 'live') return 'Live-Aufrufe';
    if (metricKey === 'engagement') return 'Interaktionen (Likes & Kommentare)';
    return 'Gesamtaufrufe (Feed + Live)';
}

function renderTimeSeriesChartSvg(days, metricKey) {
    if (!Array.isArray(days) || days.length === 0) {
        return '<div class="creator-stats-empty">Keine Tagesdaten im Zeitraum vorhanden.</div>';
    }

    const width = 560;
    const height = 210;
    const padLeft = 38;
    const padRight = 14;
    const padTop = 18;
    const padBottom = 32;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const values = days.map((d) => getMetricValue(d, metricKey));
    const maxVal = Math.max(4, ...values);
    const avgVal = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
    const stepX = plotW / days.length;
    const barW = Math.max(4, Math.min(26, stepX * 0.64));

    const yFor = (val) => padTop + plotH - (Math.max(0, val) / maxVal) * plotH;
    const avgY = yFor(avgVal);

    const yTicks = [0, Math.round(maxVal / 2), maxVal];
    const gridLinesSvg = yTicks.map((tick) => {
        const y = yFor(tick);
        return `
            <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" class="creator-chart-grid-line" />
            <text x="${padLeft - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="creator-chart-axis-text">${tick}</text>
        `;
    }).join('');

    const linePoints = days.map((d, idx) => {
        const cx = padLeft + idx * stepX + stepX / 2;
        const cy = yFor(getMetricValue(d, metricKey));
        return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    }).join(' ');

    const labelStep = days.length <= 7 ? 1 : days.length <= 30 ? 5 : 15;

    const barsSvg = days.map((d, idx) => {
        const val = getMetricValue(d, metricKey);
        const xCenter = padLeft + idx * stepX + stepX / 2;
        const barX = xCenter - barW / 2;
        const barY = yFor(val);
        const barH = Math.max(val > 0 ? 3 : 1, padTop + plotH - barY);
        const isSelected = selectedDayKey === d.dayKey;
        const showXLabel = idx === 0 || idx === days.length - 1 || idx % labelStep === 0;

        return `
            <g class="creator-chart-bar-group ${isSelected ? 'is-selected' : ''}" tabindex="0" role="button" aria-label="${escapeHtml(formatDayLong(d.dayKey))}: ${val} ${escapeHtml(getMetricLabel(metricKey))}" onclick="window.selectCreatorAnalyticsDay('${escapeHtml(d.dayKey)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.selectCreatorAnalyticsDay('${escapeHtml(d.dayKey)}');}">
                <rect x="${(padLeft + idx * stepX).toFixed(1)}" y="${padTop}" width="${stepX.toFixed(1)}" height="${plotH}" fill="transparent" />
                <rect x="${barX.toFixed(1)}" y="${barY.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" class="creator-chart-bar ${val === 0 ? 'is-zero' : ''} ${isSelected ? 'is-selected' : ''}" />
                ${showXLabel ? `<text x="${xCenter.toFixed(1)}" y="${height - 10}" text-anchor="middle" class="creator-chart-axis-text">${escapeHtml(d.label)}</text>` : ''}
            </g>
        `;
    }).join('');

    return `
        <svg viewBox="0 0 ${width} ${height}" class="creator-stats-chart-svg" role="img" aria-label="Diagramm: ${escapeHtml(getMetricLabel(metricKey))} über die letzten ${days.length} Tage">
            ${gridLinesSvg}
            <line x1="${padLeft}" y1="${avgY.toFixed(1)}" x2="${width - padRight}" y2="${avgY.toFixed(1)}" class="creator-chart-avg-line" />
            ${barsSvg}
            <polyline fill="none" points="${linePoints}" class="creator-chart-trend-line" />
        </svg>
    `;
}

function renderSelectedDayDetail(summary) {
    if (!summary || !Array.isArray(summary.days) || summary.days.length === 0) return '';
    const activeDay = summary.days.find((d) => d.dayKey === selectedDayKey)
        || summary.kpis.peakDay
        || summary.days[summary.days.length - 1];
    if (!activeDay) return '';

    return `
        <div class="creator-stats-day-detail">
            <div class="creator-stats-day-detail-title">📅 ${escapeHtml(formatDayLong(activeDay.dayKey))}</div>
            <div class="creator-stats-day-detail-pills">
                <span class="campus-badge">👁️ Gesamt: <strong>${activeDay.totalViews}</strong></span>
                <span class="campus-badge">🎬 Feed: <strong>${activeDay.postViews}</strong></span>
                <span class="campus-badge danger">🔴 Live: <strong>${activeDay.liveViews}</strong></span>
                <span class="campus-badge accent">❤️ Interaktionen: <strong>${activeDay.engagement}</strong></span>
                <span class="campus-badge success">👥 +Follower: <strong>${activeDay.newFollowers}</strong></span>
            </div>
        </div>
    `;
}

function renderAnalyticsBody(summary) {
    const body = document.getElementById('creator-analytics-body');
    if (!body) return;

    if (!summary || summary.emptyOffline) {
        body.innerHTML = `
            <div class="offline-fallback-box" style="margin: 0;">
                <div class="offline-fallback-title">📡 Offline – keine Creator-Statistiken zwischengespeichert</div>
                <div class="offline-fallback-desc">Bitte verbinde dich mit dem Internet, um deine Aufrufe über Zeit zu laden.</div>
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.refreshCreatorAnalytics()">Erneut versuchen 🔄</button>
            </div>
        `;
        return;
    }

    const { kpis, days, topPosts, topStreams, rangeDays, hasViewEvents, offline } = summary;
    const trendVal = kpis.viewsTrendPct;
    const trendText = trendVal === null
        ? 'Neu im Zeitraum'
        : `${trendVal >= 0 ? '▲ +' : '▼ '}${trendVal} % vs. Vorperiode`;
    const trendClass = trendVal === null ? '' : (trendVal >= 0 ? 'is-up' : 'is-down');
    const peakLabel = kpis.peakDay
        ? `${formatDayShort(kpis.peakDay.dayKey)} (${kpis.peakDay.totalViews} Aufrufe)`
        : '—';

    body.innerHTML = `
        ${offline ? `
            <div class="offline-fallback-box" style="margin: 0;">
                <div class="offline-fallback-title">📡 Offline-Statistiken (Cache)</div>
                <div class="offline-fallback-desc">Es werden zuletzt gespeicherte Daten angezeigt.</div>
            </div>
        ` : ''}

        <div class="creator-stats-toolbar">
            <div class="creator-stats-range-group" role="group" aria-label="Zeitraum wählen">
                ${ALLOWED_RANGES.map((r) => `
                    <button type="button" class="cat-pill ${rangeDays === r ? 'active' : ''}" onclick="window.setCreatorAnalyticsRange(${r})">${r} Tage</button>
                `).join('')}
            </div>
            <div class="creator-stats-actions-group">
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.exportCreatorAnalyticsCsv()" title="Als CSV-Datei exportieren">📥 CSV</button>
                <button type="button" class="btn btn-secondary btn-sm" onclick="window.refreshCreatorAnalytics()" title="Statistiken aktualisieren">🔄</button>
            </div>
        </div>

        <div class="creator-stats-kpi-grid">
            <div class="creator-stats-kpi-card">
                <span class="creator-stats-kpi-label">👁️ Aufrufe (${rangeDays} Tage)</span>
                <strong class="creator-stats-kpi-value">${kpis.periodTotalViews.toLocaleString('de-AT')}</strong>
                <span class="creator-stats-kpi-sub ${trendClass}">${escapeHtml(trendText)}</span>
            </div>
            <div class="creator-stats-kpi-card">
                <span class="creator-stats-kpi-label">📈 Ø Aufrufe / Tag</span>
                <strong class="creator-stats-kpi-value">${kpis.avgViewsPerDay.toLocaleString('de-AT')}</strong>
                <span class="creator-stats-kpi-sub">Peak: ${escapeHtml(peakLabel)}</span>
            </div>
            <div class="creator-stats-kpi-card">
                <span class="creator-stats-kpi-label">❤️ Engagement-Rate</span>
                <strong class="creator-stats-kpi-value">${kpis.engagementRate} %</strong>
                <span class="creator-stats-kpi-sub">${kpis.allTimeLikes} Likes • ${kpis.allTimeComments} Kommentare</span>
            </div>
            <div class="creator-stats-kpi-card">
                <span class="creator-stats-kpi-label">👥 Follower gesamt</span>
                <strong class="creator-stats-kpi-value">${kpis.totalFollowers}</strong>
                <span class="creator-stats-kpi-sub is-up">+${kpis.periodFollowers} in ${rangeDays} Tagen</span>
            </div>
        </div>

        <div class="creator-stats-chart-card">
            <div class="creator-stats-chart-header">
                <div>
                    <h4 class="creator-stats-section-title">📊 ${escapeHtml(getMetricLabel(activeMetric))} über Zeit</h4>
                    <div class="creator-stats-chart-hint">
                        ${hasViewEvents ? 'Live-View-Tracking + Beitrags-Historie' : 'Basierend auf Beitrags- & Stream-Aufrufen'} • Tippe auf einen Tag für Details
                    </div>
                </div>
                <span class="campus-badge">Gesamt All-Time: ${kpis.allTimeViews.toLocaleString('de-AT')} 👁️</span>
            </div>

            <div class="category-group creator-stats-metric-pills" role="group" aria-label="Kennzahl wählen">
                <button type="button" class="cat-pill ${activeMetric === 'all' ? 'active' : ''}" onclick="window.setCreatorAnalyticsMetric('all')">Alle Aufrufe</button>
                <button type="button" class="cat-pill ${activeMetric === 'posts' ? 'active' : ''}" onclick="window.setCreatorAnalyticsMetric('posts')">Feed-Beiträge</button>
                <button type="button" class="cat-pill ${activeMetric === 'live' ? 'active' : ''}" onclick="window.setCreatorAnalyticsMetric('live')">Live-Streams</button>
                <button type="button" class="cat-pill ${activeMetric === 'engagement' ? 'active' : ''}" onclick="window.setCreatorAnalyticsMetric('engagement')">Interaktionen</button>
            </div>

            <div class="creator-stats-chart-wrap">
                ${renderTimeSeriesChartSvg(days, activeMetric)}
            </div>

            ${renderSelectedDayDetail(summary)}
        </div>

        <div class="creator-stats-top-section">
            <h4 class="creator-stats-section-title">🔥 Top-Beiträge (${kpis.totalPostsCount} gesamt)</h4>
            ${topPosts.length === 0 ? `
                <p class="creator-stats-empty">Du hast noch keine Feed-Beiträge veröffentlicht.</p>
            ` : `
                <div class="creator-stats-top-list">
                    ${topPosts.map((p, idx) => {
                        const caption = (p.caption || '').trim() || (p.media_type === 'video' ? 'Campus-Video' : 'Campus-Foto');
                        const safeId = escapeHtml(p.id);
                        return `
                            <button type="button" class="creator-stats-top-item" onclick="window.closeCreatorAnalyticsModal(); if(window.openCommentsModal) window.openCommentsModal('${safeId}');">
                                <span class="creator-stats-top-rank">#${idx + 1}</span>
                                <span class="creator-stats-top-type">${p.media_type === 'video' ? '🎬' : '🖼️'}</span>
                                <span class="creator-stats-top-main">
                                    <span class="creator-stats-top-caption">${escapeHtml(caption.slice(0, 56))}${caption.length > 56 ? '…' : ''}</span>
                                    <span class="creator-stats-top-date">${escapeHtml(formatDayLong(toLocalDayKey(p.created_at)))}</span>
                                </span>
                                <span class="creator-stats-top-metrics">
                                    <strong>👁️ ${p.viewsCount}</strong>
                                    <span>❤️ ${p.likesCount} • 💬 ${p.commentsCount}</span>
                                </span>
                            </button>
                        `;
                    }).join('')}
                </div>
            `}
        </div>

        ${topStreams.length > 0 ? `
            <div class="creator-stats-top-section">
                <h4 class="creator-stats-section-title">🔴 Top Live-Streams (${kpis.totalStreamsCount} gesamt)</h4>
                <div class="creator-stats-top-list">
                    ${topStreams.map((s, idx) => `
                        <div class="creator-stats-top-item is-static">
                            <span class="creator-stats-top-rank">#${idx + 1}</span>
                            <span class="creator-stats-top-type">📡</span>
                            <span class="creator-stats-top-main">
                                <span class="creator-stats-top-caption">${escapeHtml(s.title || s.category || 'Campus Live-Stream')}</span>
                                <span class="creator-stats-top-date">${escapeHtml(formatDayLong(toLocalDayKey(s.created_at)))}</span>
                            </span>
                            <span class="creator-stats-top-metrics">
                                <strong>👥 ${s.viewersCount}</strong>
                                <span>❤️ ${s.likesCount}</span>
                            </span>
                        </div>
                    `).join('')}
                </div>
            </div>
        ` : ''}
    `;
}

function ensureCreatorAnalyticsModal() {
    let modal = document.getElementById('creator-analytics-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'creator-analytics-modal';
    modal.className = 'creator-stats-modal-overlay hidden';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'creator-analytics-title');

    modal.innerHTML = `
        <div class="container-box creator-stats-modal-shell">
            <div class="creator-stats-modal-header">
                <div>
                    <h3 id="creator-analytics-title" data-i18n="creatorStatsTitle" class="creator-stats-modal-title">📊 Creator-Statistiken</h3>
                    <p data-i18n="creatorStatsSubtitle" class="creator-stats-modal-subtitle">Aufrufe über Zeit, Reichweite, Engagement & Top-Inhalte</p>
                </div>
                <button type="button" onclick="window.closeCreatorAnalyticsModal()" aria-label="Creator-Statistiken schließen" class="creator-stats-close-btn">✕</button>
            </div>
            <div id="creator-analytics-body" class="creator-stats-modal-body">
                <p class="creator-stats-empty">Lade Statistiken...</p>
            </div>
        </div>
    `;

    modal.addEventListener('click', (event) => {
        if (event.target === modal) closeCreatorAnalyticsModal();
    });

    document.body.appendChild(modal);
    return modal;
}

export async function refreshCreatorAnalytics() {
    const body = document.getElementById('creator-analytics-body');
    const myEmail = getNormalizedEmail();

    if (!myEmail) {
        if (body) {
            body.innerHTML = '<p class="creator-stats-empty">Bitte logge dich ein, um deine Creator-Statistiken anzuzeigen.</p>';
        }
        return null;
    }

    if (body) {
        body.innerHTML = '<p class="creator-stats-empty">Lade Aufrufe über Zeit... ⏳</p>';
    }

    try {
        const raw = await fetchRawCreatorAnalytics(myEmail);
        if (!raw || raw.emptyOffline) {
            cachedDataset = raw;
            renderAnalyticsBody(raw);
            return null;
        }
        cachedDataset = raw;
        const summary = buildAggregatedAnalytics(raw, activeRangeDays);
        if (!selectedDayKey || !summary.days.some((d) => d.dayKey === selectedDayKey)) {
            selectedDayKey = summary.kpis.peakDay?.dayKey || summary.days[summary.days.length - 1]?.dayKey || null;
        }
        renderAnalyticsBody(summary);
        return summary;
    } catch (err) {
        console.error('Creator-Analytics Ladefehler:', err);
        if (body) {
            body.innerHTML = `
                <div class="creator-stats-error">
                    <p>Statistiken konnten nicht geladen werden.</p>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.refreshCreatorAnalytics()">Erneut versuchen 🔄</button>
                </div>
            `;
        }
        return null;
    }
}

export async function openCreatorAnalyticsModal() {
    if (!state.currentUserEmail) {
        alert('Bitte logge dich ein, um deine Creator-Statistiken zu öffnen.');
        return;
    }

    lastFocusedBeforeAnalytics = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modal = ensureCreatorAnalyticsModal();
    modal.classList.remove('hidden');

    const closeBtn = modal.querySelector('.creator-stats-close-btn');
    if (closeBtn instanceof HTMLElement) {
        requestAnimationFrame(() => closeBtn.focus());
    }

    await refreshCreatorAnalytics();
}

export function closeCreatorAnalyticsModal() {
    const modal = document.getElementById('creator-analytics-modal');
    if (modal) modal.classList.add('hidden');
    if (lastFocusedBeforeAnalytics && lastFocusedBeforeAnalytics.isConnected) {
        lastFocusedBeforeAnalytics.focus();
    }
    lastFocusedBeforeAnalytics = null;
}

export async function setCreatorAnalyticsRange(days) {
    const nextRange = ALLOWED_RANGES.includes(Number(days)) ? Number(days) : 30;
    activeRangeDays = nextRange;
    selectedDayKey = null;

    if (cachedDataset && !cachedDataset.emptyOffline) {
        const summary = buildAggregatedAnalytics(cachedDataset, activeRangeDays);
        selectedDayKey = summary.kpis.peakDay?.dayKey || summary.days[summary.days.length - 1]?.dayKey || null;
        renderAnalyticsBody(summary);
    } else {
        await refreshCreatorAnalytics();
    }
}

export function setCreatorAnalyticsMetric(metric) {
    activeMetric = ALLOWED_METRICS.includes(metric) ? metric : 'all';
    if (cachedDataset && !cachedDataset.emptyOffline) {
        const summary = buildAggregatedAnalytics(cachedDataset, activeRangeDays);
        renderAnalyticsBody(summary);
    }
}

export function selectCreatorAnalyticsDay(dayKey) {
    selectedDayKey = dayKey || null;
    if (cachedDataset && !cachedDataset.emptyOffline) {
        const summary = buildAggregatedAnalytics(cachedDataset, activeRangeDays);
        renderAnalyticsBody(summary);
    }
}

export function exportCreatorAnalyticsCsv() {
    if (!cachedDataset || cachedDataset.emptyOffline) {
        alert('Keine Statistiken zum Exportieren vorhanden.');
        return;
    }

    const summary = buildAggregatedAnalytics(cachedDataset, activeRangeDays);
    const rows = [
        ['Datum', 'Aufrufe_Gesamt', 'Aufrufe_Feed', 'Aufrufe_Live', 'Interaktionen', 'Neue_Follower']
    ];
    summary.days.forEach((d) => {
        rows.push([
            d.dayKey,
            String(d.totalViews),
            String(d.postViews),
            String(d.liveViews),
            String(d.engagement),
            String(d.newFollowers)
        ]);
    });

    const csvContent = rows.map((r) => r.join(';')).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pure_logic_creator_stats_${activeRangeDays}d_${toLocalDayKey(new Date())}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const modal = document.getElementById('creator-analytics-modal');
    if (modal && !modal.classList.contains('hidden')) {
        closeCreatorAnalyticsModal();
    }
});

window.openCreatorAnalyticsModal = openCreatorAnalyticsModal;
window.closeCreatorAnalyticsModal = closeCreatorAnalyticsModal;
window.setCreatorAnalyticsRange = setCreatorAnalyticsRange;
window.setCreatorAnalyticsMetric = setCreatorAnalyticsMetric;
window.selectCreatorAnalyticsDay = selectCreatorAnalyticsDay;
window.exportCreatorAnalyticsCsv = exportCreatorAnalyticsCsv;
window.refreshCreatorAnalytics = refreshCreatorAnalytics;