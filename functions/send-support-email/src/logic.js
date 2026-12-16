/**
 * Pure decisions for send-support-email. No Appwrite client, no network,
 * and no secrets live here.
 */

const MESSAGE_MAX_CHARACTERS = 2000;
const MAX_EMAILS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;
const REASON_LABEL_MAX_CHARACTERS = 40;

const SKIP_EXPLANATIONS = {
  hourly_cap: 'same account already sent 5+ in the last hour',
  missing_user_profile: 'support row has no user profile',
  missing_user_email: 'signed-in account has no email address',
  not_signed_in: 'no signed-in account for this event',
  user_mismatch: 'event user does not match the profile account',
  empty_message: 'support message is empty',
  rate_limit_unavailable: 'hourly send cap could not be checked',
  not_configured: 'Appwrite endpoint, project, or key is missing',
  email_not_configured: 'email provider key is not set',
};

/** Same fallback invitation-access uses when APPWRITE_DATABASE_ID is unset. */
const DEFAULT_DATABASE_ID = '6912007500389741ee0f';
const DEFAULT_SUPPORT_TABLE_ID = 'support';
const DEFAULT_USER_PROFILES_TABLE_ID = 'user_profiles';

/** Interim inbox until the support address is set on the function. */
const DEFAULT_INBOX_EMAIL = 'nevermoreapp@gmail.com';

/**
 * Sender already named on the Brevo templates (invitation, magic url).
 * There is no sender variable on the existing email functions; they send
 * through a template. This function sends a plain message from that same
 * authenticated sender and uses the existing BREVO_API_KEY variable.
 */
const DEFAULT_SENDER_EMAIL = 'louis@nevermoreapp.com';
const DEFAULT_SENDER_NAME = 'Nevermore';

const PLATFORM_KEYS = ['platform', 'appPlatform'];
const APP_VERSION_KEYS = ['appVersion', 'app_version'];

const CREATE_EVENT = /^(?:tablesdb|databases)\.([^.]+)\.(?:tables|collections)\.([^.]+)\.(?:rows|documents)\.([^.]+)\.create$/;

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function cleanId(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function headerValue(headers, name) {
  if (!isRecord(headers)) return '';
  const direct = headers[name] || headers[name.toLowerCase()];
  if (typeof direct === 'string') return direct.trim();
  const foundKey = Object.keys(headers).find((key) => key.toLowerCase() === name.toLowerCase());
  if (!foundKey) return '';
  const value = headers[foundKey];
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0].trim() : '';
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Same body shapes as send-password-reset-email: a non-empty req.bodyText
 * is the raw string; otherwise use req.body (string or already-parsed object).
 */
function readExecutionBody(req) {
  const bodyText = req && req.bodyText;
  if (typeof bodyText === 'string' && bodyText !== '') return bodyText;
  if (!req) return undefined;
  return req.body;
}

function parseEventRow(raw) {
  if (isRecord(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const payload = JSON.parse(raw);
    return isRecord(payload) ? payload : null;
  } catch {
    return null;
  }
}

function parseCreateEvent(event) {
  if (typeof event !== 'string') return null;
  const match = event.trim().match(CREATE_EVENT);
  if (!match) return null;
  return {
    databaseId: match[1],
    tableId: match[2],
    rowId: match[3],
  };
}

function rowTableId(row) {
  if (!isRecord(row)) return '';
  return cleanId(row.$tableId) || cleanId(row.$collectionId) || cleanId(row.tableId);
}

function supportTableId(env) {
  const raw = env && env.APPWRITE_SUPPORT_COLLECTION_ID;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_SUPPORT_TABLE_ID;
}

function profilesTableId(env) {
  const raw = env && env.APPWRITE_USER_PROFILES_COLLECTION_ID;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_USER_PROFILES_TABLE_ID;
}

function databaseId(env, row) {
  const fromRow = isRecord(row) ? cleanId(row.$databaseId) : '';
  if (fromRow) return fromRow;
  const raw = env && env.APPWRITE_DATABASE_ID;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_DATABASE_ID;
}

/**
 * The event must be a row/document create whose table is the support table.
 * A direct execution with no create event does not send.
 */
function isSupportCreate(parsedEvent, row, configuredTableId) {
  if (!parsedEvent || !configuredTableId || parsedEvent.tableId !== configuredTableId) {
    return false;
  }
  const fromRow = rowTableId(row);
  if (fromRow && fromRow !== configuredTableId) return false;
  return true;
}

function profileIdFromRow(row) {
  if (!isRecord(row)) return '';
  const value = row.userProfile;
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) {
    for (const entry of value) {
      const id = profileIdFromRow({ userProfile: entry });
      if (id) return id;
    }
    return '';
  }
  if (isRecord(value)) return cleanId(value.$id);
  return '';
}

/**
 * Signed-in when the event user is a real account, or the row's userProfile
 * auth id is a real account. When both ids are present they must match.
 */
function resolveSignedInUser({ eventUserId, profileAuthId, realUserIds }) {
  const eventId = cleanId(eventUserId);
  const profileId = cleanId(profileAuthId);
  const real = new Set(Array.isArray(realUserIds) ? realUserIds.filter((id) => typeof id === 'string' && id) : []);
  if (eventId && profileId && eventId !== profileId) {
    return { ok: false, reason: 'user_mismatch', userId: '' };
  }
  if (eventId && real.has(eventId)) {
    return { ok: true, reason: 'event_user', userId: eventId };
  }
  if (profileId && real.has(profileId)) {
    return { ok: true, reason: 'profile_user', userId: profileId };
  }
  return { ok: false, reason: 'not_signed_in', userId: '' };
}

function capMessage(message) {
  const text = typeof message === 'string' ? message : '';
  if (text.length <= MESSAGE_MAX_CHARACTERS) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, MESSAGE_MAX_CHARACTERS), truncated: true };
}

function countRecentTickets(rows, nowMs, currentId) {
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : 0;
  const windowStart = now - HOUR_MS;
  let count = 0;
  let sawCurrent = false;
  const list = Array.isArray(rows) ? rows : [];
  for (const row of list) {
    if (!isRecord(row)) continue;
    if (currentId && row.$id === currentId) sawCurrent = true;
    const created = Date.parse(row.$createdAt);
    if (!Number.isFinite(created) || created < windowStart || created > now) continue;
    count += 1;
  }
  if (currentId && !sawCurrent) count += 1;
  return count;
}

function withinHourlyCap(count) {
  return typeof count === 'number' && count <= MAX_EMAILS_PER_HOUR;
}

function inboxRecipient(envValue) {
  if (typeof envValue === 'string' && envValue.trim()) return envValue.trim();
  return DEFAULT_INBOX_EMAIL;
}

function isPlausibleEmail(email) {
  if (typeof email !== 'string' || email.length > 320) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function replyToAddress(userEmail) {
  const email = typeof userEmail === 'string' ? userEmail.trim() : '';
  if (!isPlausibleEmail(email)) return '';
  return email;
}

function displayName({ userName, fullName, nickname }) {
  for (const value of [userName, fullName, nickname]) {
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 200);
  }
  return 'not recorded';
}

function readOptionalField(row, profile, keys) {
  for (const source of [row, profile]) {
    if (!isRecord(source)) continue;
    for (const key of keys) {
      const value = source[key];
      if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 80);
    }
  }
  return '';
}

function formatPacificDateTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'not recorded';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * One subject-safe reason: control characters (including CR/LF) become
 * spaces so they cannot inject another header, then the text is trimmed
 * and capped. Empty reasons use the old subject label.
 */
function subjectReason(reason) {
  const cleaned = visibleReason(reason);
  if (!cleaned) return 'Help and Support';
  return cleaned.slice(0, REASON_LABEL_MAX_CHARACTERS);
}

function visibleReason(reason) {
  if (typeof reason !== 'string') return '';
  return reason.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

function logReasonLabel(reason) {
  const cleaned = visibleReason(reason)
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, ' ')
    .replace(/@/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'none';
  return cleaned.slice(0, REASON_LABEL_MAX_CHARACTERS);
}

function buildSupportEmail(fields) {
  const reason = typeof fields.reason === 'string' && fields.reason.trim()
    ? fields.reason.trim().slice(0, 80)
    : 'not recorded';
  const platform = fields.platform || 'not recorded';
  const appVersion = fields.appVersion || 'not recorded';
  const lines = [
    `Reason: ${reason}`,
    `Message: ${fields.message}`,
    `Name: ${fields.name}`,
    `Email: ${fields.userEmail}`,
    `Platform: ${platform}`,
    `App version: ${appVersion}`,
    `Ticket id: ${fields.ticketId}`,
    `Date/time (PT): ${fields.sentAtPacific}`,
  ];
  const text = lines.join('\n');
  return {
    sender: { email: DEFAULT_SENDER_EMAIL, name: DEFAULT_SENDER_NAME },
    to: fields.to,
    replyTo: fields.replyTo,
    subject: `Nevermore support: ${subjectReason(fields.reason)} (${fields.ticketId})`,
    text,
    html: `<p>${escapeHtml(text).replace(/\n/g, '<br>\n')}</p>`,
  };
}

function brevoBody(email) {
  return {
    sender: email.sender,
    to: [{ email: email.to }],
    replyTo: { email: email.replyTo },
    subject: email.subject,
    textContent: email.text,
    htmlContent: email.html,
  };
}

function safeTicketId(ticketId) {
  const id = cleanId(ticketId);
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(id)) return 'unknown';
  return id;
}

function skipLog({ ticketId, reason, label }) {
  const why = String(reason || 'skipped').replace(/[^a-z0-9_]/gi, '').slice(0, 40) || 'skipped';
  const plain = SKIP_EXPLANATIONS[why] || 'email was not sent';
  return `support email skipped ticket=${safeTicketId(ticketId)} reason=${why} (${plain}) label=${logReasonLabel(label)}`;
}

function failureLog({ ticketId, statusCode }) {
  const code = Number.isInteger(statusCode) ? statusCode : 0;
  return `support email send failed ticket=${safeTicketId(ticketId)} status=${code}`;
}

function sentLog(ticketId) {
  return `support email sent ticket=${safeTicketId(ticketId)}`;
}

/**
 * A failed send must not delete or block the support row. The function
 * returns success so Appwrite does not retry the event into a second email.
 */
function afterSendFailure() {
  return { deleteRow: false, blockRow: false, status: 200, emailed: false };
}

function planSupportEmail(input) {
  const row = isRecord(input.row) ? input.row : null;
  const ticketId = row ? cleanId(row.$id) : '';
  const label = row && typeof row.reason === 'string' ? row.reason : '';
  const base = { deleteRow: false, blockRow: false, status: 200, emailed: false, ticketId };
  const skip = (reason) => ({ ...base, action: 'skip', log: skipLog({ ticketId, reason, label }) });

  if (!isSupportCreate(input.parsedEvent, row, input.configuredTableId)) {
    return { ...base, action: 'ignore' };
  }

  const signedIn = resolveSignedInUser({
    eventUserId: input.eventUserId,
    profileAuthId: input.profile && input.profile.auth_id,
    realUserIds: input.realUserIds,
  });
  if (!signedIn.ok) {
    return skip(signedIn.reason);
  }

  const profileId = profileIdFromRow(row);
  if (!profileId) {
    return skip('missing_user_profile');
  }

  const capped = capMessage(row.message);
  if (!capped.text.trim()) {
    return skip('empty_message');
  }

  if (input.rateLimitAvailable === false) {
    return skip('rate_limit_unavailable');
  }

  const recent = countRecentTickets(input.recentRows, input.nowMs, ticketId);
  if (!withinHourlyCap(recent)) {
    return skip('hourly_cap');
  }

  const user = isRecord(input.user) ? input.user : {};
  const replyTo = replyToAddress(user.email);
  if (!replyTo) {
    return skip('missing_user_email');
  }

  const profile = isRecord(input.profile) ? input.profile : null;
  const platform = readOptionalField(row, profile, PLATFORM_KEYS);
  const appVersion = readOptionalField(row, profile, APP_VERSION_KEYS);
  const createdAt = cleanId(row.$createdAt) || new Date(input.nowMs).toISOString();
  const email = buildSupportEmail({
    reason: typeof row.reason === 'string' ? row.reason : '',
    message: capped.text,
    name: displayName({
      userName: user.name,
      fullName: profile && profile.full_name,
      nickname: profile && profile.nickname,
    }),
    userEmail: replyTo,
    platform,
    appVersion,
    ticketId,
    sentAtPacific: formatPacificDateTime(createdAt),
    to: inboxRecipient(input.inbox),
    replyTo,
  });

  return {
    ...base,
    action: 'send',
    emailed: true,
    truncated: capped.truncated,
    email,
    brevoBody: brevoBody(email),
    profileId,
  };
}

module.exports = {
  MESSAGE_MAX_CHARACTERS,
  MAX_EMAILS_PER_HOUR,
  HOUR_MS,
  DEFAULT_DATABASE_ID,
  DEFAULT_SUPPORT_TABLE_ID,
  DEFAULT_USER_PROFILES_TABLE_ID,
  DEFAULT_INBOX_EMAIL,
  DEFAULT_SENDER_EMAIL,
  DEFAULT_SENDER_NAME,
  PLATFORM_KEYS,
  APP_VERSION_KEYS,
  headerValue,
  readExecutionBody,
  parseEventRow,
  parseCreateEvent,
  rowTableId,
  supportTableId,
  profilesTableId,
  databaseId,
  isSupportCreate,
  profileIdFromRow,
  resolveSignedInUser,
  capMessage,
  countRecentTickets,
  withinHourlyCap,
  inboxRecipient,
  replyToAddress,
  displayName,
  readOptionalField,
  formatPacificDateTime,
  buildSupportEmail,
  brevoBody,
  skipLog,
  failureLog,
  sentLog,
  afterSendFailure,
  planSupportEmail,
};
