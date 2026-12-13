// js/features/qr-card.js - Dynamischer QR-Code-Generator & Campus-Visitenkarte (Punkt 38)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { safeAsyncAction } from '../network.js';
import { prefetchStaffBadges, getStaffMetaForEmail, renderStaffBadgeHtml } from './staff-verification.js';

const QR_CARD_CACHE_PREFIX = 'pure_logic_qr_profile_v1_';
const PENDING_QR_PROFILE_KEY = 'pure_logic_pending_qr_profile';

const QR_LEVEL_L_SPECS = [
    null,
    { version: 1,  data: 19,  ec: 7,  g1Blocks: 1, g1Data: 19,  g2Blocks: 0, g2Data: 0,  align: [] },
    { version: 2,  data: 34,  ec: 10, g1Blocks: 1, g1Data: 34,  g2Blocks: 0, g2Data: 0,  align: [6, 18] },
    { version: 3,  data: 55,  ec: 15, g1Blocks: 1, g1Data: 55,  g2Blocks: 0, g2Data: 0,  align: [6, 22] },
    { version: 4,  data: 80,  ec: 20, g1Blocks: 1, g1Data: 80,  g2Blocks: 0, g2Data: 0,  align: [6, 26] },
    { version: 5,  data: 108, ec: 26, g1Blocks: 1, g1Data: 108, g2Blocks: 0, g2Data: 0,  align: [6, 30] },
    { version: 6,  data: 136, ec: 18, g1Blocks: 2, g1Data: 68,  g2Blocks: 0, g2Data: 0,  align: [6, 34] },
    { version: 7,  data: 156, ec: 20, g1Blocks: 2, g1Data: 78,  g2Blocks: 0, g2Data: 0,  align: [6, 22, 38] },
    { version: 8,  data: 194, ec: 24, g1Blocks: 2, g1Data: 97,  g2Blocks: 0, g2Data: 0,  align: [6, 24, 42] },
    { version: 9,  data: 232, ec: 30, g1Blocks: 2, g1Data: 116, g2Blocks: 0, g2Data: 0,  align: [6, 26, 46] },
    { version: 10, data: 274, ec: 18, g1Blocks: 2, g1Data: 68,  g2Blocks: 2, g2Data: 69, align: [6, 28, 50] },
    { version: 11, data: 324, ec: 20, g1Blocks: 4, g1Data: 81,  g2Blocks: 0, g2Data: 0,  align: [6, 30, 54] },
    { version: 12, data: 370, ec: 24, g1Blocks: 2, g1Data: 92,  g2Blocks: 2, g2Data: 93, align: [6, 32, 58] }
];

const QR_STYLE_PRESETS = {
    classic: { fg: '#0f172a', bg: '#ffffff', accent: '#6366f1', labelKey: 'qrStyleClassic', fallback: 'Classic' },
    indigo:  { fg: '#312e81', bg: '#ffffff', accent: '#4f46e5', labelKey: 'qrStyleIndigo',  fallback: 'Indigo' },
    cyber:   { fg: '#831843', bg: '#ffffff', accent: '#ec4899', labelKey: 'qrStyleCyber',   fallback: 'Cyber Rose' }
};

let currentQrProfile = null;
let currentQrMode = 'profile'; // 'profile' | 'vcard'
let currentQrStyle = 'classic';
let showEmailOnCard = false;
let showScoreOnCard = true;
let lastFocusedBeforeQrModal = null;
let deepLinkHandled = false;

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
    } catch (e) {}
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

// ==========================================
// 1. Offline-fähiger QR-Code Encoder (GF256 + Reed-Solomon + Masking)
// ==========================================
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(function initGaloisField() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGeneratorPoly(ecCount) {
    let poly = [1];
    for (let i = 0; i < ecCount; i++) {
        const next = new Array(poly.length + 1).fill(0);
        const factor = GF_EXP[i];
        for (let j = 0; j < poly.length; j++) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], factor);
        }
        poly = next;
    }
    return poly;
}

function computeRsEc(dataBytes, ecCount) {
    const gen = buildRsGeneratorPoly(ecCount);
    const res = new Uint8Array(ecCount);
    for (let i = 0; i < dataBytes.length; i++) {
        const factor = dataBytes[i] ^ res[0];
        res.copyWithin(0, 1);
        res[ecCount - 1] = 0;
        if (factor !== 0) {
            for (let j = 0; j < ecCount; j++) {
                res[j] ^= gfMul(gen[j + 1], factor);
            }
        }
    }
    return res;
}

function bchFormatInfo(mask) {
    const data = (1 << 3) | (mask & 7); // Error Correction Level L = 01
    let d = data << 10;
    for (let i = 4; i >= 0; i--) {
        if ((d >>> (i + 10)) & 1) {
            d ^= (0x537 << i);
        }
    }
    return (((data << 10) | d) ^ 0x5412) & 0x7fff;
}

function bchVersionInfo(version) {
    let d = version << 12;
    for (let i = 5; i >= 0; i--) {
        if ((d >>> (i + 12)) & 1) {
            d ^= (0x1f25 << i);
        }
    }
    return ((version << 12) | d) & 0x3ffff;
}

function encodeQrBitStream(bytes, spec) {
    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) {
            bits.push((val >>> i) & 1);
        }
    };

    const countBits = spec.version <= 9 ? 8 : 16;
    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, countBits);
    for (let i = 0; i < bytes.length; i++) {
        pushBits(bytes[i], 8);
    }

    const totalDataBits = spec.data * 8;
    const terminatorLen = Math.min(4, totalDataBits - bits.length);
    for (let i = 0; i < terminatorLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (bits.length < totalDataBits) {
        pushBits(padBytes[padIdx % 2], 8);
        padIdx++;
    }

    const dataCodewords = new Uint8Array(spec.data);
    for (let i = 0; i < spec.data; i++) {
        let byteVal = 0;
        for (let b = 0; b < 8; b++) {
            byteVal = (byteVal << 1) | bits[i * 8 + b];
        }
        dataCodewords[i] = byteVal;
    }

    const blocks = [];
    let offset = 0;
    for (let i = 0; i < spec.g1Blocks; i++) {
        const slice = dataCodewords.subarray(offset, offset + spec.g1Data);
        blocks.push({ data: slice, ec: computeRsEc(slice, spec.ec) });
        offset += spec.g1Data;
    }
    for (let i = 0; i < spec.g2Blocks; i++) {
        const slice = dataCodewords.subarray(offset, offset + spec.g2Data);
        blocks.push({ data: slice, ec: computeRsEc(slice, spec.ec) });
        offset += spec.g2Data;
    }

    const finalCodewords = [];
    const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
    for (let i = 0; i < maxDataLen; i++) {
        for (const blk of blocks) {
            if (i < blk.data.length) finalCodewords.push(blk.data[i]);
        }
    }
    for (let i = 0; i < spec.ec; i++) {
        for (const blk of blocks) {
            finalCodewords.push(blk.ec[i]);
        }
    }

    const finalBits = [];
    for (const cw of finalCodewords) {
        for (let b = 7; b >= 0; b--) {
            finalBits.push((cw >>> b) & 1);
        }
    }
    return finalBits;
}

function createQrBaseMatrix(spec) {
    const size = spec.version * 4 + 17;
    const matrix = Array.from({ length: size }, () => new Uint8Array(size));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, val) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        matrix[r][c] = val ? 1 : 0;
        reserved[r][c] = 1;
    };

    const drawFinder = (top, left) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const r = top + dr;
                const c = left + dc;
                if (r < 0 || c < 0 || r >= size || c >= size) continue;
                const isSep = dr === -1 || dr === 7 || dc === -1 || dc === 7;
                const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
                const isCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
                setFunc(r, c, !isSep && (isBorder || isCore));
            }
        }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
        setFunc(6, i, i % 2 === 0);
        setFunc(i, 6, i % 2 === 0);
    }

    setFunc(size - 8, 8, 1);

    const coords = spec.align;
    for (const r of coords) {
        for (const c of coords) {
            if (
                (r <= 8 && c <= 8) ||
                (r <= 8 && c >= size - 9) ||
                (r >= size - 9 && c <= 8)
            ) {
                continue;
            }
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const isDark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
                    setFunc(r + dr, c + dc, isDark);
                }
            }
        }
    }

    // Format-Information reservieren
    for (let i = 0; i <= 8; i++) {
        if (i !== 6) {
            reserved[8][i] = 1;
            reserved[i][8] = 1;
        }
    }
    for (let i = 0; i < 8; i++) {
        reserved[8][size - 1 - i] = 1;
        if (i < 7) reserved[size - 1 - i][8] = 1;
    }

    // Version-Information (ab Version 7)
    if (spec.version >= 7) {
        const verBits = bchVersionInfo(spec.version);
        for (let i = 0; i < 18; i++) {
            const bit = (verBits >>> i) & 1;
            const a = Math.floor(i / 3);
            const b = i % 3;
            setFunc(a, size - 11 + b, bit);
            setFunc(size - 11 + b, a, bit);
        }
    }

    return { size, matrix, reserved };
}

function applyMaskPattern(maskId, r, c) {
    switch (maskId) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        default: return false;
    }
}

function writeFormatInfo(matrix, size, maskId) {
    const fmt = bchFormatInfo(maskId);
    for (let i = 0; i <= 5; i++) {
        const bit = (fmt >>> (14 - i)) & 1;
        matrix[8][i] = bit;
    }
    matrix[8][7] = (fmt >>> 8) & 1;
    matrix[8][8] = (fmt >>> 7) & 1;
    matrix[7][8] = (fmt >>> 6) & 1;
    for (let i = 0; i <= 5; i++) {
        matrix[5 - i][8] = (fmt >>> (5 - i)) & 1;
    }

    for (let i = 0; i < 7; i++) {
        matrix[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;
    }
    for (let i = 0; i < 8; i++) {
        matrix[8][size - 8 + i] = (fmt >>> (7 - i)) & 1;
    }
}

function evaluateQrPenalty(matrix, size) {
    let penalty = 0;

    // Regel 1: >= 5 gleiche Module in Zeile/Spalte
    for (let r = 0; r < size; r++) {
        let runColor = matrix[r][0];
        let runLen = 1;
        for (let c = 1; c < size; c++) {
            if (matrix[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = matrix[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    for (let c = 0; c < size; c++) {
        let runColor = matrix[0][c];
        let runLen = 1;
        for (let r = 1; r < size; r++) {
            if (matrix[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = matrix[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // Regel 2: 2x2 Blöcke gleicher Farbe
    for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
            const v = matrix[r][c];
            if (v === matrix[r][c + 1] && v === matrix[r + 1][c] && v === matrix[r + 1][c + 1]) {
                penalty += 3;
            }
        }
    }

    // Regel 3: Finder-ähnliche Muster (1011101 + 4x0)
    const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r++) {
        for (let c = 0; c <= size - 11; c++) {
            let m1 = true;
            let m2 = true;
            let m3 = true;
            let m4 = true;
            for (let k = 0; k < 11; k++) {
                if (matrix[r][c + k] !== p1[k]) m1 = false;
                if (matrix[r][c + k] !== p2[k]) m2 = false;
                if (matrix[c + k][r] !== p1[k]) m3 = false;
                if (matrix[c + k][r] !== p2[k]) m4 = false;
            }
            if (m1 || m2) penalty += 40;
            if (m3 || m4) penalty += 40;
        }
    }

    // Regel 4: Verhältnis dunkler Module
    let dark = 0;
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (matrix[r][c]) dark++;
        }
    }
    const percent = (dark * 100) / (size * size);
    const prev5 = Math.floor(percent / 5) * 5;
    const next5 = prev5 + 5;
    penalty += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

    return penalty;
}

export function generateQrMatrix(text) {
    const encoder = new TextEncoder();
    let bytes = encoder.encode(String(text || ''));

    let selectedSpec = null;
    for (let v = 1; v < QR_LEVEL_L_SPECS.length; v++) {
        const spec = QR_LEVEL_L_SPECS[v];
        const headerBits = v <= 9 ? 12 : 20;
        const capacityBytes = Math.floor((spec.data * 8 - headerBits) / 8);
        if (bytes.length <= capacityBytes) {
            selectedSpec = spec;
            break;
        }
    }

    if (!selectedSpec) {
        selectedSpec = QR_LEVEL_L_SPECS[QR_LEVEL_L_SPECS.length - 1];
        const maxCap = Math.floor((selectedSpec.data * 8 - 20) / 8);
        bytes = bytes.slice(0, maxCap);
    }

    const bitStream = encodeQrBitStream(bytes, selectedSpec);
    const { size, matrix: baseMatrix, reserved } = createQrBaseMatrix(selectedSpec);

    // Datenbits im Zig-Zag-Muster eintragen
    let bitIdx = 0;
    let dirUp = true;
    for (let col = size - 1; col > 0; col -= 2) {
        if (col === 6) col--;
        for (let step = 0; step < size; step++) {
            const row = dirUp ? size - 1 - step : step;
            for (let dc = 0; dc < 2; dc++) {
                const c = col - dc;
                if (!reserved[row][c]) {
                    baseMatrix[row][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
                }
            }
        }
        dirUp = !dirUp;
    }

    let bestMask = 0;
    let bestScore = Infinity;
    let bestMatrix = null;

    for (let mask = 0; mask < 8; mask++) {
        const candidate = baseMatrix.map((row) => Uint8Array.from(row));
        for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) {
                if (!reserved[r][c] && applyMaskPattern(mask, r, c)) {
                    candidate[r][c] ^= 1;
                }
            }
        }
        writeFormatInfo(candidate, size, mask);
        const score = evaluateQrPenalty(candidate, size);
        if (score < bestScore) {
            bestScore = score;
            bestMask = mask;
            bestMatrix = candidate;
        }
    }

    return {
        version: selectedSpec.version,
        size,
        mask: bestMask,
        matrix: bestMatrix
    };
}

export function renderQrSvgString(text, options = {}) {
    const fg = options.fg || '#0f172a';
    const bg = options.bg || '#ffffff';
    const quietZone = typeof options.quietZone === 'number' ? options.quietZone : 4;
    const { size, matrix } = generateQrMatrix(text);
    const total = size + quietZone * 2;

    const rects = [];
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (matrix[r][c]) {
                rects.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
            }
        }
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="${escapeHtml(t('qrImageAlt', 'Campus-Profil QR-Code'))}" class="qr-code-svg"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${rects.join('')}" fill="${fg}"/></svg>`;
}

// ==========================================
// 2. Profildaten & Payload-Builder
// ==========================================
function getCacheKey(email) {
    return `${QR_CARD_CACHE_PREFIX}${String(email || '').trim().toLowerCase()}`;
}

function readCachedProfile(email) {
    try {
        const raw = localStorage.getItem(getCacheKey(email));
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function writeCachedProfile(email, data) {
    try {
        localStorage.setItem(getCacheKey(email), JSON.stringify(data));
    } catch (e) {}
}

function buildOwnDomFallbackProfile(email) {
    const cleanEmail = String(email || state.currentUserEmail || '').trim();
    const domName =
        document.getElementById('profile-fullname')?.value?.trim() ||
        document.getElementById('my-profile-display-name')?.textContent?.trim() ||
        cleanEmail.split('@')[0] ||
        'Campus Student';
    const domHandle = (
        document.getElementById('profile-username')?.value?.trim() ||
        document.getElementById('my-profile-handle-preview')?.textContent?.replace(/^@/, '').trim() ||
        cleanEmail.split('@')[0] ||
        'campus'
    ).replace(/^@/, '');
    const domUni = document.getElementById('profile-university')?.value?.trim() || 'Universität Wien';
    const domBio = document.getElementById('profile-bio')?.value?.trim() || '';
    const domAvatar =
        document.getElementById('profile-avatar')?.value?.trim() ||
        document.getElementById('my-profile-avatar-preview')?.getAttribute('src') ||
        '';
    const scoreText = document.getElementById('score')?.textContent || '0';
    const parsedScore = parseInt(scoreText, 10);

    return {
        email: cleanEmail,
        full_name: domName,
        username: domHandle,
        university: domUni,
        bio: domBio,
        avatar_url: domAvatar,
        logic_score: Number.isNaN(parsedScore) ? 0 : parsedScore,
        is_verified_student: Boolean(state.isVerifiedStudent || cleanEmail.toLowerCase().endsWith('.ac.at')),
        is_staff_verified: false,
        staff_role: '',
        staff_institution: '',
        staff_department: ''
    };
}

async function fetchProfileForQrCard(targetEmail = '') {
    const email = String(targetEmail || state.currentUserEmail || '').trim().toLowerCase();
    if (!email) return null;

    const cached = readCachedProfile(email);
    const isOwn = email === String(state.currentUserEmail || '').trim().toLowerCase();

    if (!navigator.onLine) {
        return cached || (isOwn ? buildOwnDomFallbackProfile(email) : null);
    }

    await prefetchStaffBadges([email]);

    const { data, error } = await safeAsyncAction(
        () => _supabase
            .from('users')
            .select('email, full_name, username, university, bio, avatar_url, logic_score, is_verified_student, is_staff_verified, staff_role, staff_department, staff_institution')
            .eq('email', email)
            .maybeSingle(),
        { silent: true }
    );

    if (error || !data) {
        return cached || (isOwn ? buildOwnDomFallbackProfile(email) : null);
    }

    writeCachedProfile(email, data);
    return data;
}

export function buildCampusProfileShareUrl(profile) {
    const base = `${window.location.origin}${window.location.pathname}`;
    const identifier = (profile?.username || '').trim() || (profile?.email || '').trim();
    if (!identifier) return base;
    return `${base}?profile=${encodeURIComponent(identifier)}`;
}

function buildVCardPayload(profile) {
    const clean = (val) => String(val || '').replace(/[\r\n;]/g, ' ').trim();
    const fullName = clean(profile.full_name || profile.username || 'Campus Member');
    const handle = clean(profile.username || (profile.email ? profile.email.split('@')[0] : 'campus'));
    const org = clean(profile.staff_institution || profile.university || 'PURE LOGIC Campus');
    const title = clean(profile.staff_role || 'Studierende/r');
    const profileUrl = buildCampusProfileShareUrl(profile);

    const lines = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:${fullName}`,
        `ORG:${org}`,
        `TITLE:${title}`
    ];

    if (showEmailOnCard && profile.email) {
        lines.push(`EMAIL;TYPE=INTERNET:${clean(profile.email)}`);
    }
    if (profileUrl) {
        lines.push(`URL:${profileUrl}`);
    }
    lines.push(`NOTE:PURE LOGIC @${handle}`);
    lines.push('END:VCARD');

    return lines.join('\n');
}

function getCurrentQrPayload(profile) {
    if (!profile) return window.location.href;
    if (currentQrMode === 'vcard') {
        return buildVCardPayload(profile);
    }
    return buildCampusProfileShareUrl(profile);
}

function getRankLabel(score) {
    const s = Number(score || 0);
    if (s >= 1000) return '👑 Campus-Legende';
    if (s >= 500) return '🔥 Hörsaal-Pro';
    if (s >= 200) return '⚡ Uni-Veteran';
    if (s >= 50) return '📚 Durchstarter';
    return '☕ Frischer Erstie';
}

// ==========================================
// 3. Visitenkarten-Modal & Rendering
// ==========================================
function ensureQrBusinessCardModal() {
    let modal = document.getElementById('qr-business-card-modal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'qr-business-card-modal';
    modal.className = 'hidden tab-content qr-modal-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'qr-card-modal-title');

    modal.innerHTML = `
        <div class="container-box qr-card-modal-shell">
            <div class="qr-card-modal-header">
                <div>
                    <h3 id="qr-card-modal-title" class="qr-card-modal-title">🪪 ${escapeHtml(t('qrModalTitle', 'Campus-Visitenkarte'))}</h3>
                    <p class="qr-card-modal-subtitle">${escapeHtml(t('qrModalSubtitle', 'Dynamischer QR-Code zum Scannen, Vernetzen & Speichern'))}</p>
                </div>
                <button type="button" id="qr-card-close-btn" class="qr-modal-close-btn" aria-label="${escapeHtml(t('closeBtn', 'Schließen'))}">✕</button>
            </div>

            <div class="qr-mode-switch" role="tablist" aria-label="${escapeHtml(t('qrModeSwitchLabel', 'QR-Code-Format wählen'))}">
                <button type="button" role="tab" id="qr-mode-profile-btn" class="qr-mode-btn active" aria-selected="true" data-qr-mode="profile">🔗 ${escapeHtml(t('qrModeProfile', 'Campus-Profil'))}</button>
                <button type="button" role="tab" id="qr-mode-vcard-btn" class="qr-mode-btn" aria-selected="false" data-qr-mode="vcard">📇 ${escapeHtml(t('qrModeVcard', 'vCard-Kontakt'))}</button>
            </div>

            <div id="qr-business-card-preview" class="qr-business-card-preview"></div>

            <div class="qr-card-controls">
                <div class="qr-style-picker" aria-label="${escapeHtml(t('qrStyleLabel', 'QR-Farbstil'))}">
                    ${Object.entries(QR_STYLE_PRESETS).map(([key, preset]) => `
                        <button type="button" class="qr-style-pill ${key === currentQrStyle ? 'active' : ''}" data-qr-style="${key}">
                            <span class="qr-style-dot" style="background:${preset.fg}; border-color:${preset.accent};"></span>
                            <span>${escapeHtml(t(preset.labelKey, preset.fallback))}</span>
                        </button>
                    `).join('')}
                </div>

                <div class="qr-card-toggles">
                    <label class="qr-toggle-label">
                        <input type="checkbox" id="qr-toggle-email" ${showEmailOnCard ? 'checked' : ''}>
                        <span>${escapeHtml(t('qrShowEmail', 'E-Mail anzeigen'))}</span>
                    </label>
                    <label class="qr-toggle-label">
                        <input type="checkbox" id="qr-toggle-score" ${showScoreOnCard ? 'checked' : ''}>
                        <span>${escapeHtml(t('qrShowScore', 'Campus-Punkte anzeigen'))}</span>
                    </label>
                </div>
            </div>

            <div id="qr-card-status-msg" class="qr-card-status hidden" role="status" aria-live="polite"></div>

            <div class="qr-card-actions">
                <button type="button" id="qr-download-png-btn" class="btn qr-action-primary">📥 ${escapeHtml(t('qrDownloadPng', 'Als PNG speichern'))}</button>
                <button type="button" id="qr-copy-link-btn" class="btn btn-secondary qr-action-secondary">🔗 ${escapeHtml(t('qrCopyLink', 'Link kopieren'))}</button>
                <button type="button" id="qr-share-card-btn" class="btn btn-secondary qr-action-secondary">📲 ${escapeHtml(t('qrShareBtn', 'Teilen'))}</button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    modal.addEventListener('click', (event) => {
        if (event.target === modal) {
            closeQrBusinessCardModal();
        }
    });

    modal.querySelector('#qr-card-close-btn')?.addEventListener('click', () => {
        closeQrBusinessCardModal();
    });

    modal.querySelectorAll('[data-qr-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const nextMode = btn.getAttribute('data-qr-mode');
            if (!nextMode) return;
            currentQrMode = nextMode;
            modal.querySelectorAll('[data-qr-mode]').forEach((b) => {
                const isActive = b.getAttribute('data-qr-mode') === currentQrMode;
                b.classList.toggle('active', isActive);
                b.setAttribute('aria-selected', String(isActive));
            });
            renderQrBusinessCardContent();
        });
    });

    modal.querySelectorAll('[data-qr-style]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const nextStyle = btn.getAttribute('data-qr-style');
            if (!nextStyle || !QR_STYLE_PRESETS[nextStyle]) return;
            currentQrStyle = nextStyle;
            modal.querySelectorAll('[data-qr-style]').forEach((b) => {
                b.classList.toggle('active', b.getAttribute('data-qr-style') === currentQrStyle);
            });
            renderQrBusinessCardContent();
        });
    });

    modal.querySelector('#qr-toggle-email')?.addEventListener('change', (e) => {
        showEmailOnCard = Boolean(e.target?.checked);
        renderQrBusinessCardContent();
    });

    modal.querySelector('#qr-toggle-score')?.addEventListener('change', (e) => {
        showScoreOnCard = Boolean(e.target?.checked);
        renderQrBusinessCardContent();
    });

    modal.querySelector('#qr-download-png-btn')?.addEventListener('click', () => {
        downloadQrBusinessCardPng();
    });

    modal.querySelector('#qr-copy-link-btn')?.addEventListener('click', () => {
        copyQrProfileLink();
    });

    modal.querySelector('#qr-share-card-btn')?.addEventListener('click', () => {
        shareQrBusinessCard();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            const m = document.getElementById('qr-business-card-modal');
            if (m && !m.classList.contains('hidden')) {
                closeQrBusinessCardModal();
            }
        }
    });

    return modal;
}

function showQrStatus(text, isError = false) {
    const box = document.getElementById('qr-card-status-msg');
    if (!box) return;
    box.textContent = text;
    box.classList.remove('hidden', 'is-error', 'is-success');
    box.classList.add(isError ? 'is-error' : 'is-success');
    clearTimeout(box._hideTimer);
    box._hideTimer = setTimeout(() => {
        box.classList.add('hidden');
    }, 3200);
}

function renderQrBusinessCardContent() {
    const container = document.getElementById('qr-business-card-preview');
    if (!container) return;

    if (!currentQrProfile) {
        container.innerHTML = `<p class="qr-card-loading">${escapeHtml(t('qrLoading', 'Visitenkarte wird geladen...'))}</p>`;
        return;
    }

    const profile = currentQrProfile;
    const displayName = profile.full_name || profile.username || profile.email?.split('@')[0] || 'Campus Member';
    const handle = `@${(profile.username || profile.email?.split('@')[0] || 'campus').replace(/^@/, '')}`;
    const uni = profile.university || 'PURE LOGIC Campus';
    const score = typeof profile.logic_score === 'number' ? profile.logic_score : 0;
    const preset = QR_STYLE_PRESETS[currentQrStyle] || QR_STYLE_PRESETS.classic;
    const payload = getCurrentQrPayload(profile);
    const svgHtml = renderQrSvgString(payload, { fg: preset.fg, bg: preset.bg, quietZone: 4 });

    const staffMeta = getStaffMetaForEmail(profile.email) || (
        profile.is_staff_verified
            ? {
                is_staff_verified: true,
                staff_role: profile.staff_role,
                staff_institution: profile.staff_institution || profile.university,
                staff_department: profile.staff_department
            }
            : null
    );
    const staffBadgeHtml = staffMeta?.is_staff_verified ? renderStaffBadgeHtml(staffMeta, { compact: true }) : '';
    const studentBadgeHtml = profile.is_verified_student
        ? `<span class="qr-student-pill">🎓 .ac.at Verified</span>`
        : '';

    const avatarFallbackSvg = `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2'><path d='M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2'/><circle cx='12' cy='7' r='4'/></svg>`;
    const avatarSrc = profile.avatar_url || avatarFallbackSvg;

    container.innerHTML = `
        <article class="qr-card-surface" style="--qr-card-accent: ${preset.accent};">
            <div class="qr-card-banner">
                <span class="qr-card-brand">PURE LOGIC • CAMPUS ID</span>
                <span class="qr-card-mode-tag">${currentQrMode === 'vcard' ? 'vCard 3.0' : 'Live Link'}</span>
            </div>

            <div class="qr-card-identity">
                <img class="qr-card-avatar" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(displayName)}" onerror="this.src='${avatarFallbackSvg}'">
                <div class="qr-card-identity-text">
                    <h4 class="qr-card-name">${escapeHtml(displayName)}</h4>
                    <div class="qr-card-handle">${escapeHtml(handle)}</div>
                    <div class="qr-card-uni">🏛️ ${escapeHtml(uni)}</div>
                    <div class="qr-card-badges">
                        ${studentBadgeHtml}
                        ${staffBadgeHtml}
                    </div>
                </div>
            </div>

            ${showEmailOnCard && profile.email ? `<div class="qr-card-email">✉️ ${escapeHtml(profile.email)}</div>` : ''}
            ${showScoreOnCard ? `<div class="qr-card-score-row"><span>${escapeHtml(getRankLabel(score))}</span><strong>⚡ ${score} P</strong></div>` : ''}
            ${profile.bio ? `<p class="qr-card-bio">${escapeHtml(profile.bio)}</p>` : ''}

            <div class="qr-code-frame">
                <div class="qr-code-box">${svgHtml}</div>
                <div class="qr-code-hint">
                    ${currentQrMode === 'vcard'
                        ? escapeHtml(t('qrHintVcard', 'Mit Kamera scannen, um den Kontakt direkt im Adressbuch zu speichern'))
                        : escapeHtml(t('qrHintProfile', 'Mit Kamera scannen, um das Campus-Profil direkt zu öffnen'))}
                </div>
            </div>
        </article>
    `;
}

export async function openQrBusinessCardModal(targetEmail = '') {
    const email = String(targetEmail || state.currentUserEmail || '').trim();
    if (!email) {
        alert(t('qrLoginRequired', 'Bitte logge dich zuerst ein, um deine Campus-Visitenkarte zu öffnen.'));
        return;
    }

    const modal = ensureQrBusinessCardModal();
    lastFocusedBeforeQrModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Labels bei Sprachwechsel dynamisch auffrischen
    const titleEl = modal.querySelector('#qr-card-modal-title');
    if (titleEl) titleEl.textContent = `🪪 ${t('qrModalTitle', 'Campus-Visitenkarte')}`;

    currentQrProfile = null;
    modal.classList.remove('hidden');
    renderQrBusinessCardContent();

    const profile = await fetchProfileForQrCard(email);
    currentQrProfile = profile || buildOwnDomFallbackProfile(email);
    renderQrBusinessCardContent();

    const closeBtn = modal.querySelector('#qr-card-close-btn');
    if (closeBtn instanceof HTMLElement) {
        requestAnimationFrame(() => closeBtn.focus());
    }
}

export function closeQrBusinessCardModal() {
    const modal = document.getElementById('qr-business-card-modal');
    if (modal) modal.classList.add('hidden');
    if (lastFocusedBeforeQrModal && lastFocusedBeforeQrModal.isConnected) {
        lastFocusedBeforeQrModal.focus();
    }
    lastFocusedBeforeQrModal = null;
}

// ==========================================
// 4. PNG-Visitenkarte zeichnen & exportieren / teilen
// ==========================================
function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
}

function loadImageWithTimeout(src, timeoutMs = 2500) {
    return new Promise((resolve) => {
        if (!src || src.startsWith('data:image/svg+xml')) {
            resolve(null);
            return;
        }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const timer = setTimeout(() => resolve(null), timeoutMs);
        img.onload = () => {
            clearTimeout(timer);
            resolve(img);
        };
        img.onerror = () => {
            clearTimeout(timer);
            resolve(null);
        };
        img.src = src;
    });
}

async function buildQrCardCanvasBlob(profile) {
    const W = 900;
    const H = 1280;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const preset = QR_STYLE_PRESETS[currentQrStyle] || QR_STYLE_PRESETS.classic;
    const displayName = profile.full_name || profile.username || profile.email?.split('@')[0] || 'Campus Member';
    const handle = `@${(profile.username || profile.email?.split('@')[0] || 'campus').replace(/^@/, '')}`;
    const uni = profile.university || 'PURE LOGIC Campus';
    const score = typeof profile.logic_score === 'number' ? profile.logic_score : 0;

    // Hintergrund
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#0f172a');
    bgGrad.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Visitenkarte Rahmen
    drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 42);
    ctx.fillStyle = '#111827';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = preset.accent;
    ctx.stroke();

    // Header-Balken
    const hdrGrad = ctx.createLinearGradient(48, 48, W - 48, 165);
    hdrGrad.addColorStop(0, preset.accent);
    hdrGrad.addColorStop(1, '#ec4899');
    ctx.save();
    drawRoundedRect(ctx, 48, 48, W - 96, 120, 42);
    ctx.clip();
    ctx.fillStyle = hdrGrad;
    ctx.fillRect(48, 48, W - 96, 120);
    ctx.restore();

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 28px system-ui, -apple-system, sans-serif';
    ctx.fillText('PURE LOGIC • CAMPUS ID', 92, 118);

    ctx.textAlign = 'right';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(currentQrMode === 'vcard' ? 'vCard 3.0' : 'CAMPUS LINK', W - 92, 118);
    ctx.textAlign = 'left';

    // Avatar oder Initialen
    const avatarX = 165;
    const avatarY = 275;
    const avatarR = 72;
    const avatarImg = await loadImageWithTimeout(profile.avatar_url);

    ctx.save();
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (avatarImg) {
        ctx.drawImage(avatarImg, avatarX - avatarR, avatarY - avatarR, avatarR * 2, avatarR * 2);
    } else {
        ctx.fillStyle = preset.accent;
        ctx.fillRect(avatarX - avatarR, avatarY - avatarR, avatarR * 2, avatarR * 2);
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 52px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(displayName.charAt(0).toUpperCase(), avatarX, avatarY + 2);
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarR + 2, 0, Math.PI * 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = preset.accent;
    ctx.stroke();

    // Profilinfos
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 40px system-ui, -apple-system, sans-serif';
    ctx.fillText(displayName.slice(0, 24), 268, 250);

    ctx.fillStyle = '#a5b4fc';
    ctx.font = '700 28px system-ui, -apple-system, sans-serif';
    ctx.fillText(handle.slice(0, 28), 268, 294);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(`🏛️ ${uni.slice(0, 32)}`, 268, 336);

    let extraY = 398;
    if (showEmailOnCard && profile.email) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 22px system-ui, -apple-system, sans-serif';
        ctx.fillText(`✉️ ${profile.email.slice(0, 44)}`, 92, extraY);
        extraY += 40;
    }

    if (showScoreOnCard) {
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '800 24px system-ui, -apple-system, sans-serif';
        ctx.fillText(`${getRankLabel(score)}  •  ⚡ ${score} P`, 92, extraY);
    }

    // QR-Code auf weißer Fläche mit Quiet-Zone zeichnen
    const payload = getCurrentQrPayload(profile);
    const { size, matrix } = generateQrMatrix(payload);
    const qrBoxSize = 580;
    const qrBoxX = (W - qrBoxSize) / 2;
    const qrBoxY = 485;

    drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 32);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    const quiet = 4;
    const totalModules = size + quiet * 2;
    const cellSize = Math.floor(qrBoxSize / totalModules);
    const actualQrPx = cellSize * totalModules;
    const offsetX = qrBoxX + Math.floor((qrBoxSize - actualQrPx) / 2);
    const offsetY = qrBoxY + Math.floor((qrBoxSize - actualQrPx) / 2);

    ctx.fillStyle = preset.fg;
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (matrix[r][c]) {
                ctx.fillRect(
                    offsetX + (c + quiet) * cellSize,
                    offsetY + (r + quiet) * cellSize,
                    cellSize,
                    cellSize
                );
            }
        }
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '600 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(
        currentQrMode === 'vcard'
            ? t('qrPngFooterVcard', 'QR-Code scannen, um Kontakt zu speichern')
            : t('qrPngFooterProfile', 'QR-Code scannen, um Campus-Profil zu öffnen'),
        W / 2,
        1125
    );

    ctx.fillStyle = '#64748b';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('PURE LOGIC • GenZ Campus Wien', W / 2, 1175);

    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

export async function downloadQrBusinessCardPng() {
    if (!currentQrProfile) return;
    try {
        const blob = await buildQrCardCanvasBlob(currentQrProfile);
        if (!blob) {
            showQrStatus(t('qrPngError', 'PNG-Export fehlgeschlagen.'), true);
            return;
        }
        const safeName = (currentQrProfile.username || 'campus-id')
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '_');
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `pure-logic-card-${safeName}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        showQrStatus(t('qrPngSaved', 'Visitenkarte als PNG gespeichert! 📥'));
    } catch (err) {
        console.error('QR-PNG Export Fehler:', err);
        showQrStatus(t('qrPngError', 'PNG-Export fehlgeschlagen.'), true);
    }
}

export async function copyQrProfileLink() {
    if (!currentQrProfile) return;
    const url = buildCampusProfileShareUrl(currentQrProfile);
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(url);
        } else {
            const ta = document.createElement('textarea');
            ta.value = url;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
        showQrStatus(t('qrLinkCopied', 'Profil-Link in die Zwischenablage kopiert! 🔗'));
    } catch (err) {
        showQrStatus(t('qrCopyError', 'Kopieren nicht möglich.'), true);
    }
}

export async function shareQrBusinessCard() {
    if (!currentQrProfile) return;
    const shareUrl = buildCampusProfileShareUrl(currentQrProfile);
    const displayName = currentQrProfile.full_name || currentQrProfile.username || 'PURE LOGIC';
    const shareText = `🪪 ${displayName} • ${t('qrShareText', 'Scanne meine PURE LOGIC Campus-Visitenkarte:')}`;

    if (navigator.share) {
        try {
            const blob = await buildQrCardCanvasBlob(currentQrProfile);
            if (blob && typeof File !== 'undefined') {
                const file = new File([blob], 'pure-logic-card.png', { type: 'image/png' });
                if (navigator.canShare && navigator.canShare({ files: [file] })) {
                    await navigator.share({
                        title: `PURE LOGIC • ${displayName}`,
                        text: shareText,
                        url: shareUrl,
                        files: [file]
                    });
                    return;
                }
            }
            await navigator.share({
                title: `PURE LOGIC • ${displayName}`,
                text: shareText,
                url: shareUrl
            });
            return;
        } catch (err) {
            if (err?.name === 'AbortError') return;
        }
    }

    const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`;
    window.open(waUrl, '_blank');
}

// ==========================================
// 5. Deep-Link Handling (?profile=...) nach QR-Scan
// ==========================================
export function capturePendingQrProfileParam() {
    try {
        const params = new URLSearchParams(window.location.search);
        const param = (params.get('profile') || '').trim();
        if (param) {
            sessionStorage.setItem(PENDING_QR_PROFILE_KEY, param);
            return param;
        }
        return sessionStorage.getItem(PENDING_QR_PROFILE_KEY) || '';
    } catch (e) {
        return '';
    }
}

export async function handleQrProfileDeepLink() {
    if (deepLinkHandled) return;
    const targetParam = capturePendingQrProfileParam();
    if (!targetParam || !state.currentUserEmail) return;

    deepLinkHandled = true;

    let resolvedEmail = '';
    if (targetParam.includes('@')) {
        resolvedEmail = targetParam.toLowerCase();
    } else if (navigator.onLine) {
        const { data } = await safeAsyncAction(
            () => _supabase
                .from('users')
                .select('email')
                .ilike('username', targetParam)
                .maybeSingle(),
            { silent: true }
        );
        if (data?.email) resolvedEmail = data.email;
    }

    try {
        sessionStorage.removeItem(PENDING_QR_PROFILE_KEY);
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('profile');
        window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
    } catch (e) {}

    if (!resolvedEmail) return;

    if (resolvedEmail.toLowerCase() === state.currentUserEmail.toLowerCase()) {
        if (typeof window.switchTab === 'function') window.switchTab('profile');
        await openQrBusinessCardModal(resolvedEmail);
        return;
    }

    if (typeof window.openPublicProfile === 'function') {
        await window.openPublicProfile(resolvedEmail);
    }
}

capturePendingQrProfileParam();

window.openQrBusinessCardModal = openQrBusinessCardModal;
window.closeQrBusinessCardModal = closeQrBusinessCardModal;
window.downloadQrBusinessCardPng = downloadQrBusinessCardPng;
window.copyQrProfileLink = copyQrProfileLink;
window.shareQrBusinessCard = shareQrBusinessCard;
window.handleQrProfileDeepLink = handleQrProfileDeepLink;
window.generateQrMatrix = generateQrMatrix;
window.renderQrSvgString = renderQrSvgString;