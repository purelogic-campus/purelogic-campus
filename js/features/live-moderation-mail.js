// js/features/live-moderation-mail.js • Automatische E-Mail-Benachrichtigung an Streamer nach Moderationsaktionen (Punkt 60)
import { _supabase } from '../config.js';
import { state } from '../state.js';
import { renderOfflineBanner, isNetworkError } from '../network.js';

const LOCAL_MAIL_QUEUE_KEY = 'pure_logic_mod_mail_queue_v1';
const LOCAL_MAIL_LOG_KEY = 'pure_logic_mod_mail_log_v1';

function canUseNetwork() {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getActionMeta(actionType) {
  const type = String(actionType || '').toLowerCase();
  if (type === 'ban') return { label: 'Stream-Bann', icon: '🚫', color: '#ef4444' };
  if (type === 'timeout') return { label: 'Stream-Timeout', icon: '⏳', color: '#f59e0b' };
  return { label: 'Chat-Mute', icon: '🔇', color: '#818cf8' };
}

function formatDurationLabel(record) {
  if (!record) return 'Unbekannt';
  if (record.action_type === 'ban') {
    if (record.is_permanent) return 'Permanent (dauerhaft)';
    const m = Math.max(1, Number(record.duration_months) || 1);
    return `${m} ${m === 1 ? 'Monat' : 'Monate'}`;
  }
  const mins = Math.max(1, Number(record.duration_minutes) || 10);
  return `${mins} Minuten`;
}

function readLocalJson(key, fallback = []) {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : fallback;
    return Array.isArray(parsed) ? parsed : fallback;
  } catch (_e) {
    return fallback;
  }
}

function writeLocalJson(key, list, maxItems = 80) {
  try {
    localStorage.setItem(key, JSON.stringify((list || []).slice(-maxItems)));
  } catch (_e) {}
}

function saveToLocalMailLog(entry) {
  if (!entry) return;
  const logs = readLocalJson(LOCAL_MAIL_LOG_KEY, []);
  const filtered = logs.filter((item) => !(item.case_number === entry.case_number && item.recipient_email === entry.recipient_email));
  filtered.push(entry);
  writeLocalJson(LOCAL_MAIL_LOG_KEY, filtered, 100);
}

function enqueueOfflineMail(payload) {
  if (!payload) return;
  const queue = readLocalJson(LOCAL_MAIL_QUEUE_KEY, []);
  const exists = queue.some((q) => q.case_number === payload.case_number && q.recipient_email === payload.recipient_email);
  if (!exists) {
    queue.push(payload);
    writeLocalJson(LOCAL_MAIL_QUEUE_KEY, queue, 60);
  }
}

export async function resolveStreamerRegisteredEmail(hostEmail) {
  const fallbackEmail = String(hostEmail || state.currentUserEmail || '').trim().toLowerCase();
  if (!fallbackEmail || !canUseNetwork()) return { email: fallbackEmail, displayName: fallbackEmail.split('@')[0] || 'Streamer' };

  try {
    const { data } = await _supabase
      .from('users')
      .select('email, full_name, username')
      .ilike('email', fallbackEmail)
      .limit(1)
      .maybeSingle();

    const resolvedEmail = String(data?.email || fallbackEmail).trim().toLowerCase();
    const displayName = data?.full_name || data?.username || resolvedEmail.split('@')[0] || 'Streamer';
    return { email: resolvedEmail, displayName };
  } catch (_e) {
    return { email: fallbackEmail, displayName: fallbackEmail.split('@')[0] || 'Streamer' };
  }
}

export function buildModerationEmailPayload(moderationRecord, recipientInfo, streamContext = {}) {
  const meta = getActionMeta(moderationRecord.action_type);
  const durationLabel = formatDurationLabel(moderationRecord);
  const recipientEmail = String(recipientInfo?.email || moderationRecord.host_email || '').trim().toLowerCase();
  const recipientName = String(recipientInfo?.displayName || recipientEmail.split('@')[0] || 'Streamer');
  const streamTitle = String(streamContext.streamTitle || 'Campus Live-Stream').trim();
  const createdAt = moderationRecord.created_at ? new Date(moderationRecord.created_at) : new Date();
  const timeLabel = Number.isNaN(createdAt.getTime())
    ? new Date().toLocaleString('de-AT')
    : createdAt.toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const expiryLabel = moderationRecord.is_permanent
    ? 'Unbefristet (Permanent)'
    : moderationRecord.expires_at
      ? new Date(moderationRecord.expires_at).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
      : '-';

  const subject = `[PURE LOGIC] ${meta.icon} ${meta.label} in deinem Stream • Fall ${moderationRecord.case_number}`;
  const bodyText = [
    `Hallo ${recipientName},`,
    '',
    `in deinem Live-Stream "${streamTitle}" wurde soeben eine Moderations-/Strafaktion durchgeführt:`,
    `- Aktion: ${meta.label}`,
    `- Dauer: ${durationLabel}`,
    `- Ablaufzeitpunkt: ${expiryLabel}`,
    `- Fallnummer: ${moderationRecord.case_number}`,
    `- Betroffener Zuschauer: ${moderationRecord.target_email}`,
    `- Ausgeführt von: ${moderationRecord.moderator_email}`,
    `- Begründung: ${moderationRecord.reason}`,
    `- Zeitpunkt: ${timeLabel} Uhr`,
    '',
    'Diese E-Mail wurde automatisch an deine im Campus-Account hinterlegte E-Mail-Adresse gesendet.',
    'Viele Grüße',
    'Dein PURE LOGIC Campus-Team'
  ].join('\n');

  const bodyHtml = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;background:#0f172a;color:#f8fafc;border-radius:14px;overflow:hidden;border:1px solid #334155;">
      <div style="padding:18px 20px;background:linear-gradient(135deg,#1e293b,#0f172a);border-bottom:2px solid ${meta.color};">
        <div style="font-size:12px;font-weight:800;color:${meta.color};text-transform:uppercase;letter-spacing:0.6px;">${meta.icon} Live-Moderation • PURE LOGIC</div>
        <h2 style="margin:6px 0 0;font-size:18px;color:#ffffff;">${escapeHtml(meta.label)} protokolliert</h2>
      </div>
      <div style="padding:18px 20px;font-size:13px;line-height:1.55;">
        <p style="margin:0 0 12px;">Hallo <strong>${escapeHtml(recipientName)}</strong>,</p>
        <p style="margin:0 0 14px;color:#cbd5e1;">in deinem Live-Stream <strong>${escapeHtml(streamTitle)}</strong> wurde folgende Strafaktion ausgeführt:</p>
        <table style="width:100%;border-collapse:collapse;background:#1e293b;border-radius:10px;overflow:hidden;font-size:12px;">
          <tr><td style="padding:8px 12px;color:#94a3b8;">Aktion</td><td style="padding:8px 12px;font-weight:700;color:${meta.color};">${escapeHtml(meta.label)}</td></tr>
          <tr><td style="padding:8px 12px;color:#94a3b8;">Dauer</td><td style="padding:8px 12px;font-weight:700;">${escapeHtml(durationLabel)}</td></tr>
          <tr><td style="padding:8px 12px;color:#94a3b8;">Fallnummer</td><td style="padding:8px 12px;font-family:monospace;color:#a5b4fc;font-weight:700;">${escapeHtml(moderationRecord.case_number)}</td></tr>
          <tr><td style="padding:8px 12px;color:#94a3b8;">Betroffener</td><td style="padding:8px 12px;">${escapeHtml(moderationRecord.target_email)}</td></tr>
          <tr><td style="padding:8px 12px;color:#94a3b8;">Ausgeführt von</td><td style="padding:8px 12px;">${escapeHtml(moderationRecord.moderator_email)}</td></tr>
          <tr><td style="padding:8px 12px;color:#94a3b8;">Grund</td><td style="padding:8px 12px;">${escapeHtml(moderationRecord.reason)}</td></tr>
          <tr><td style="padding:8px 12px;color:#94a3b8;">Zeitpunkt</td><td style="padding:8px 12px;">${escapeHtml(timeLabel)} Uhr</td></tr>
        </table>
      </div>
    </div>`;

  return {
    moderation_id: String(moderationRecord.id || ''),
    case_number: String(moderationRecord.case_number || ''),
    stream_id: String(moderationRecord.stream_id || ''),
    host_email: String(moderationRecord.host_email || recipientEmail).trim().toLowerCase(),
    recipient_email: recipientEmail,
    moderator_email: String(moderationRecord.moderator_email || state.currentUserEmail || '').trim().toLowerCase(),
    target_email: String(moderationRecord.target_email || '').trim().toLowerCase(),
    action_type: String(moderationRecord.action_type || 'mute').toLowerCase(),
    duration_label: durationLabel,
    reason: String(moderationRecord.reason || ''),
    stream_title: streamTitle,
    subject,
    body_text: bodyText,
    body_html: bodyHtml,
    created_at: moderationRecord.created_at || new Date().toISOString()
  };
}

async function upsertNotificationLogRow(mailPayload, statusPatch = {}) {
  if (!canUseNetwork()) return;
  try {
    const row = {
      moderation_id: mailPayload.moderation_id || null,
      case_number: mailPayload.case_number,
      stream_id: mailPayload.stream_id,
      host_email: mailPayload.host_email,
      recipient_email: mailPayload.recipient_email,
      moderator_email: mailPayload.moderator_email,
      target_email: mailPayload.target_email,
      action_type: mailPayload.action_type,
      duration_label: mailPayload.duration_label,
      reason: mailPayload.reason,
      subject: mailPayload.subject,
      body_text: mailPayload.body_text,
      body_html: mailPayload.body_html,
      delivery_status: statusPatch.delivery_status || 'queued',
      delivery_provider: statusPatch.delivery_provider || null,
      provider_message_id: statusPatch.provider_message_id || null,
      error_message: statusPatch.error_message || null,
      sent_at: statusPatch.sent_at || null
    };
    await _supabase.from('streamer_moderation_email_notifications').upsert([row], { onConflict: 'case_number, recipient_email' });
  } catch (_e) {}
}

async function createStreamerInAppNotification(mailPayload) {
  if (!canUseNetwork() || !mailPayload?.recipient_email) return;
  try {
    const meta = getActionMeta(mailPayload.action_type);
    await _supabase.from('notifications').insert([{
      user_email: mailPayload.recipient_email,
      actor_email: mailPayload.moderator_email,
      type: 'live_moderation',
      message: `${meta.icon} ${meta.label} gegen ${mailPayload.target_email.split('@')[0]} (${mailPayload.case_number}) • E-Mail an ${mailPayload.recipient_email} ausgelöst`,
      is_read: false,
      created_at: new Date().toISOString()
    }]);
  } catch (_e) {}
}

async function dispatchMailViaEdgeFunction(mailPayload) {
  let deliveryStatus = 'queued';
  let deliveryProvider = 'db_queue';
  let providerMessageId = null;
  let errorMessage = null;
  let sentAt = null;

  try {
    const { data, error } = await _supabase.functions.invoke('send-moderation-email', { body: mailPayload });
    if (!error && data && (data.sent === true || data.status === 'sent' || data.ok === true)) {
      deliveryStatus = 'sent';
      deliveryProvider = data.provider || 'edge_function';
      providerMessageId = data.messageId || data.id || null;
      sentAt = new Date().toISOString();
    } else if (error) {
      if (isNetworkError(error)) throw error;
      deliveryStatus = 'queued';
      deliveryProvider = 'db_queue';
      errorMessage = error.message || 'Edge-Function nicht aktiv – in DB-Queue gespeichert.';
    } else if (data && data.queued) {
      deliveryStatus = 'queued';
      deliveryProvider = data.provider || 'db_queue';
      errorMessage = data.note || null;
    }
  } catch (err) {
    if (isNetworkError(err)) throw err;
    deliveryStatus = 'queued';
    deliveryProvider = 'db_queue';
    errorMessage = err?.message || 'Fallback auf DB-Queue.';
  }

  await upsertNotificationLogRow(mailPayload, {
    delivery_status: deliveryStatus,
    delivery_provider: deliveryProvider,
    provider_message_id: providerMessageId,
    error_message: errorMessage,
    sent_at: sentAt
  });

  const savedEntry = {
    ...mailPayload,
    delivery_status: deliveryStatus,
    delivery_provider: deliveryProvider,
    provider_message_id: providerMessageId,
    error_message: errorMessage,
    sent_at: sentAt
  };
  saveToLocalMailLog(savedEntry);
  return savedEntry;
}

export async function notifyStreamerOfModerationAction(moderationRecord, streamContext = {}) {
  if (!moderationRecord || !moderationRecord.host_email) return { ok: false, reason: 'missing_host' };
  const recipientInfo = await resolveStreamerRegisteredEmail(moderationRecord.host_email);
  const mailPayload = buildModerationEmailPayload(moderationRecord, recipientInfo, streamContext);

  if (!canUseNetwork()) {
    enqueueOfflineMail(mailPayload);
    saveToLocalMailLog({ ...mailPayload, delivery_status: 'pending', error_message: 'Offline – wird bei Verbindung gesendet.' });
    renderOfflineBanner(true);
    return { ok: true, queuedOffline: true, recipientEmail: mailPayload.recipient_email, caseNumber: mailPayload.case_number };
  }

  try {
    const result = await dispatchMailViaEdgeFunction(mailPayload);
    await createStreamerInAppNotification(mailPayload);
    return {
      ok: true,
      sent: result.delivery_status === 'sent',
      queued: result.delivery_status === 'queued',
      recipientEmail: result.recipient_email,
      caseNumber: result.case_number,
      status: result.delivery_status
    };
  } catch (err) {
    if (isNetworkError(err)) {
      enqueueOfflineMail(mailPayload);
      saveToLocalMailLog({ ...mailPayload, delivery_status: 'pending', error_message: 'Netzwerkfehler – im Offline-Speicher vorgemerkt.' });
      renderOfflineBanner(true);
      return { ok: true, queuedOffline: true, recipientEmail: mailPayload.recipient_email, caseNumber: mailPayload.case_number };
    }
    return { ok: false, recipientEmail: mailPayload.recipient_email, caseNumber: mailPayload.case_number, error: err?.message };
  }
}

export async function flushPendingModerationEmails() {
  if (!canUseNetwork()) return 0;
  const queue = readLocalJson(LOCAL_MAIL_QUEUE_KEY, []);
  if (queue.length === 0) return 0;

  const remaining = [];
  let processed = 0;
  for (const item of queue) {
    try {
      await dispatchMailViaEdgeFunction(item);
      await createStreamerInAppNotification(item);
      processed += 1;
    } catch (_err) {
      remaining.push(item);
    }
  }
  writeLocalJson(LOCAL_MAIL_QUEUE_KEY, remaining, 60);
  return processed;
}

export async function getStreamerModerationEmailLogs(hostEmail = '', limit = 30) {
  const targetHost = String(hostEmail || state.currentUserEmail || '').trim().toLowerCase();
  const localLogs = readLocalJson(LOCAL_MAIL_LOG_KEY, []).filter((entry) => !targetHost || String(entry.host_email || '').toLowerCase() === targetHost);

  if (!canUseNetwork() || !targetHost) {
    return localLogs.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()).slice(0, limit);
  }

  try {
    const { data, error } = await _supabase
      .from('streamer_moderation_email_notifications')
      .select('*')
      .or(`host_email.eq.${targetHost},recipient_email.eq.${targetHost}`)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (!error && Array.isArray(data)) {
      const merged = new Map();
      localLogs.forEach((l) => merged.set(`${l.case_number}_${l.recipient_email}`, l));
      data.forEach((d) => merged.set(`${d.case_number}_${d.recipient_email}`, d));
      return Array.from(merged.values())
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
        .slice(0, limit);
    }
  } catch (_e) {}

  return localLogs.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()).slice(0, limit);
}

window.addEventListener('online', () => {
  flushPendingModerationEmails().catch(() => {});
});
window.flushPendingModerationEmails = flushPendingModerationEmails;
window.getStreamerModerationEmailLogs = getStreamerModerationEmailLogs;