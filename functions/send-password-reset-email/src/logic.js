/**
 * Pure decisions for send-password-reset-email. No Appwrite client, no
 * network, and no secrets live here.
 */

/** Fixed floor so known-user and unknown-user replies take the same time. */
const MIN_RESPONSE_MS = 1500;

const RESET_COOLDOWN_MS = 60 * 1000;
const RESET_WINDOW_MS = 60 * 60 * 1000;
const RESET_MAX_PER_WINDOW = 5;

/**
 * users.updatePrefs replaces the whole prefs object. This key is merged in
 * and every other key is copied through unchanged.
 */
const PASSWORD_RESET_PREF_KEY = 'passwordResetSentAt';

/**
 * Appwrite Users.createToken length is 4–128 characters. 64 is inside that
 * range. 900 seconds is the platform default (15 minutes) and is inside the
 * allowed expire range (60 seconds through the project long-login limit).
 * Confirm exchanges this secret with account.createSession on a keyless
 * client. That call is not an account recovery secret, so
 * account.updateRecovery does not apply. Appwrite stores the token itself
 * (hashed) and deletes it when the exchange succeeds. That deletion is the
 * used marker. Nothing in our tables records it, and no column is added.
 */
const RESET_TOKEN_LENGTH = 64;
const RESET_TOKEN_EXPIRE_SECONDS = 900;

const CONFIRM_ACTION = 'confirm';

/** Shown for a used link, an expired link, and a secret that does not match. */
const RESET_LINK_EXPIRED_MESSAGE =
  'This reset link has expired or was already used. Request a new one.';

const CONFIRM_FAILED_MESSAGE = 'Failed to reset password. Please try again.';

/**
 * Exact origin + path strings today's clients put in `deepLink`.
 * Comparison is literal: a query, hash, trailing slash, or different host
 * does not match, and no token is minted.
 *
 * Mobile (`src/constants/deepLinks.ts` PASSWORD_RESET_LINK, used by
 * `src/services/auth.service.ts` when callers omit `url`):
 *   https://app.nevermoreapp.com/reset-password
 * The app also claims the apex host for that path (`app.json`
 * associatedDomains and the Android intent filter for nevermoreapp.com
 * `/reset-password`; `getRouteFromDeepLink` accepts the path):
 *   https://nevermoreapp.com/reset-password
 *
 * Admin (`admin/src/lib/auth.ts`: `window.location.origin + '/create-new-password'`).
 * Production origins are the two hosts above, not a Vercel preview:
 *   https://app.nevermoreapp.com/create-new-password
 *   https://nevermoreapp.com/create-new-password
 *
 * `nevermoreapp://` is built by admin DeepLinkRedirect after the mail is
 * already sent. Neither client posts that scheme here, so it is not listed.
 * No `*.vercel.app` origin is listed.
 */
const ALLOWED_RESET_DEEP_LINKS = Object.freeze([
  'https://app.nevermoreapp.com/reset-password',
  'https://nevermoreapp.com/reset-password',
  'https://app.nevermoreapp.com/create-new-password',
  'https://nevermoreapp.com/create-new-password',
]);

const GENERIC_SUCCESS_BODY = Object.freeze({ success: true });

/**
 * Same database id invitation-access uses when APPWRITE_DATABASE_ID is unset.
 * The admin coach check reads user_profiles with the function key. The id is
 * not a secret; it is already in functions/invitation-access/src/logic.js.
 */
const DEFAULT_DATABASE_ID = '6912007500389741ee0f';
const DEFAULT_USER_PROFILES_TABLE_ID = 'user_profiles';

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPlainObject(value) {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Appwrite's Node runtime parses an application/json execution into req.body
 * and keeps the raw string on req.bodyText. Clients send a JSON string.
 * A non-empty bodyText is the raw payload; otherwise use req.body.
 */
function readExecutionBody(req) {
  const bodyText = req && req.bodyText;
  if (typeof bodyText === 'string' && bodyText !== '') return bodyText;
  if (!req) return undefined;
  return req.body;
}

/**
 * A string is JSON.parse'd. A plain object is the payload as-is.
 * Arrays, null, empty input, and invalid JSON stay rejected.
 */
function parseBody(raw) {
  if (isPlainObject(raw)) {
    return { ok: true, payload: raw };
  }
  if (typeof raw !== 'string' || raw === '') {
    return { ok: false };
  }
  try {
    const payload = JSON.parse(raw);
    if (!isRecord(payload)) return { ok: false };
    return { ok: true, payload };
  } catch {
    return { ok: false };
  }
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function isPlausibleEmail(email) {
  if (typeof email !== 'string' || email.length > 320) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isAllowedDeepLink(deepLink) {
  return typeof deepLink === 'string' && ALLOWED_RESET_DEEP_LINKS.includes(deepLink);
}

/**
 * Basic input check only. Anything past this, including a rejected deep
 * link, is a generic success so the caller cannot tell emails apart.
 */
function validateResetInput(payload) {
  if (!isRecord(payload)) {
    return { ok: false, reason: 'invalid_json' };
  }
  const email = normalizeEmail(payload.email);
  const deepLink = payload.deepLink;
  if (!email || typeof deepLink !== 'string' || deepLink.length === 0) {
    return { ok: false, reason: 'invalid_input' };
  }
  if (!isPlausibleEmail(email)) {
    return { ok: false, reason: 'invalid_input' };
  }
  return { ok: true, email, deepLink };
}

function publicResponse(reason) {
  if (reason === 'invalid_json') {
    return { status: 400, body: { success: false, message: 'Invalid JSON payload' } };
  }
  if (reason === 'invalid_input') {
    return {
      status: 400,
      body: { success: false, message: 'email and deepLink are required' },
    };
  }
  return { status: 200, body: { success: true } };
}

function genericSuccessResponse() {
  return { status: 200, body: { success: true } };
}

/**
 * Admin recovery sends `audience: 'coach'` (or `source: 'admin'`). Anything
 * else, including a missing flag, is the mobile path: any known user.
 */
function resetAudience(payload) {
  if (!isRecord(payload)) return 'any';
  if (payload.audience === 'coach' || payload.source === 'admin') return 'coach';
  return 'any';
}

/**
 * Same rule as invitation-access `isCoachAccount`: the Auth user whose
 * user_profiles row (matched on auth_id) has type coach. There is no separate
 * admin profile type. A missing or mismatched profile is not eligible.
 */
function isCoachAccount(account, profile) {
  if (!isRecord(account) || typeof account.$id !== 'string' || !account.$id) {
    return false;
  }
  if (!isRecord(profile) || profile.auth_id !== account.$id) {
    return false;
  }
  return profile.type === 'coach';
}

/**
 * Unknown accounts never send. A coach audience sends only for an eligible
 * coach. Any other audience sends for every known account (mobile).
 */
function shouldSendReset({ audience, account, profile }) {
  if (!isRecord(account) || typeof account.$id !== 'string' || !account.$id) {
    return false;
  }
  if (audience === 'coach') return isCoachAccount(account, profile);
  return true;
}

function padDelayMs(startedAt, now, minimum = MIN_RESPONSE_MS) {
  if (typeof startedAt !== 'number' || typeof now !== 'number') return minimum;
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return minimum;
  return Math.max(0, minimum - (now - startedAt));
}

function maskEmail(email) {
  const normalized = normalizeEmail(email);
  const at = normalized.indexOf('@');
  if (at <= 0 || at !== normalized.lastIndexOf('@')) return '***';
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  if (dot <= 0 || dot === domain.length - 1) return '***';
  const host = domain.slice(0, dot);
  const tld = domain.slice(dot);
  return `${local.charAt(0)}***@${host.charAt(0)}***${tld}`;
}

function redactSecrets(text, email) {
  const raw = text == null ? '' : String(text);
  const masked = maskEmail(email);
  const normalized = normalizeEmail(email);
  let out = raw;
  if (normalized) out = out.split(normalized).join(masked);
  if (typeof email === 'string' && email && email !== normalized) {
    out = out.split(email).join(masked);
  }
  return out.slice(0, 500);
}

function numericTimestamps(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const entry of value) {
    if (typeof entry === 'number' && Number.isFinite(entry)) out.push(entry);
  }
  return out;
}

function timestampsFromPrefs(prefs) {
  if (!isRecord(prefs)) return [];
  return numericTimestamps(prefs[PASSWORD_RESET_PREF_KEY]);
}

/**
 * Rolling hour, then a 60s gap. `timestamps` is what to store when `send`
 * is true (previous window entries plus `now`). When `send` is false the
 * list is the window that caused the skip, and prefs are left unchanged.
 */
function decideCooldown(existingTimestamps, now) {
  const windowStart = now - RESET_WINDOW_MS;
  const inWindow = numericTimestamps(existingTimestamps).filter(
    (stamp) => stamp <= now && stamp > windowStart
  );
  let latest = null;
  for (const stamp of inWindow) {
    if (latest === null || stamp > latest) latest = stamp;
  }
  if (latest !== null && now - latest < RESET_COOLDOWN_MS) {
    return { send: false, reason: 'cooldown', timestamps: inWindow };
  }
  if (inWindow.length >= RESET_MAX_PER_WINDOW) {
    return { send: false, reason: 'hourly_cap', timestamps: inWindow };
  }
  return { send: true, reason: 'ok', timestamps: inWindow.concat(now) };
}

/**
 * Copy every existing pref, then set the reset history. updatePrefs stores
 * this object as the entire prefs document.
 */
function mergeResetPrefs(existingPrefs, timestamps) {
  const next = {};
  if (isRecord(existingPrefs)) {
    for (const key of Object.keys(existingPrefs)) {
      next[key] = existingPrefs[key];
    }
  }
  next[PASSWORD_RESET_PREF_KEY] = timestamps;
  return next;
}

function buildResetRedirect(deepLink, userId, secret) {
  const separator = deepLink.includes('?') ? '&' : '?';
  return `${deepLink}${separator}userId=${encodeURIComponent(userId)}&secret=${encodeURIComponent(secret)}`;
}

function readServerKey(source) {
  const envKey = source && typeof source.envKey === 'string' ? source.envKey.trim() : '';
  if (envKey) return envKey;
  const header = source && source.headerKey;
  const headerKey = Array.isArray(header) ? header[0] : header;
  return typeof headerKey === 'string' ? headerKey.trim() : '';
}

function parseTemplateId(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) return null;
  return value;
}

function isConfirmRequest(payload) {
  return isRecord(payload) && payload.action === CONFIRM_ACTION;
}

/**
 * Confirm carries userId, secret, and the new password. It never takes an
 * email, so this path cannot widen the send-side enumeration checks.
 */
function validateConfirmInput(payload) {
  if (!isConfirmRequest(payload)) {
    return { ok: false, reason: 'not_confirm' };
  }
  const userId = typeof payload.userId === 'string' ? payload.userId.trim() : '';
  const secret = typeof payload.secret === 'string' ? payload.secret.trim() : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  if (!userId || userId.length > 36 || !secret || secret.length > 256 || !password || password.length > 256) {
    return { ok: false, reason: 'invalid_confirm' };
  }
  return { ok: true, userId, secret, password };
}

/**
 * Same rules Appwrite applies to a users.createToken row: the secret must
 * match, the row must not already have been exchanged, and `now` must be
 * inside the expire instant. `expireAt` is milliseconds.
 */
function tokenLifetimeState({ secretMatches, used, expireAt, now }) {
  if (secretMatches !== true) return 'wrong_secret';
  if (used === true) return 'used';
  if (typeof expireAt !== 'number' || typeof now !== 'number') return 'expired';
  if (!Number.isFinite(expireAt) || !Number.isFinite(now) || now >= expireAt) return 'expired';
  return 'valid';
}

/**
 * Live createSession failures. Appwrite returns one 401 user_invalid_token
 * ("Invalid token passed in the request.") for a wrong secret, a deleted
 * (already used) token, and an expired token. Distinct wording still maps
 * onto used or expired when a response actually says so.
 */
function classifyTokenExchange(error) {
  if (!isRecord(error)) return 'other';
  const type = typeof error.type === 'string' ? error.type : '';
  const message = typeof error.message === 'string' ? error.message : '';
  const code = typeof error.code === 'number' ? error.code : null;
  const lower = message.toLowerCase();
  const tokenFailure =
    type === 'user_invalid_token' ||
    type === 'user_invalid_credentials' ||
    code === 401 ||
    lower.includes('invalid token') ||
    lower.includes('invalid credentials') ||
    lower.includes('expired') ||
    lower.includes('already used');
  if (!tokenFailure) return 'other';
  if (lower.includes('expired')) return 'expired';
  if (lower.includes('already used') || lower.includes('already been used')) return 'used';
  return 'wrong_secret';
}

function decideConfirm({ sessionId, error }) {
  if (!error) {
    return {
      outcome: 'valid',
      updatePassword: true,
      deleteSession: typeof sessionId === 'string' && sessionId.length > 0,
    };
  }
  const outcome = classifyTokenExchange(error);
  return { outcome, updatePassword: false, deleteSession: false };
}

function confirmInvalidResponse() {
  return {
    status: 400,
    body: { success: false, reason: 'invalid_confirm', message: 'userId, secret, and password are required' },
  };
}

function confirmExchangeResponse(outcome) {
  if (outcome === 'used' || outcome === 'expired' || outcome === 'wrong_secret') {
    return {
      status: 401,
      body: {
        success: false,
        reason: outcome,
        message: RESET_LINK_EXPIRED_MESSAGE,
      },
    };
  }
  return {
    status: 500,
    body: { success: false, reason: 'confirm_failed', message: CONFIRM_FAILED_MESSAGE },
  };
}

function confirmWriteResponse({ updated }) {
  if (updated) {
    return { status: 200, body: { success: true } };
  }
  return {
    status: 500,
    body: { success: false, reason: 'password_update_failed', message: CONFIRM_FAILED_MESSAGE },
  };
}

function redactConfirmText(text, secret, password) {
  let out = text == null ? '' : String(text);
  if (typeof secret === 'string' && secret) out = out.split(secret).join('[redacted]');
  if (typeof password === 'string' && password && password !== secret) {
    out = out.split(password).join('[redacted]');
  }
  return out.slice(0, 500);
}

module.exports = {
  MIN_RESPONSE_MS,
  RESET_COOLDOWN_MS,
  RESET_WINDOW_MS,
  RESET_MAX_PER_WINDOW,
  PASSWORD_RESET_PREF_KEY,
  RESET_TOKEN_LENGTH,
  RESET_TOKEN_EXPIRE_SECONDS,
  CONFIRM_ACTION,
  RESET_LINK_EXPIRED_MESSAGE,
  CONFIRM_FAILED_MESSAGE,
  ALLOWED_RESET_DEEP_LINKS,
  GENERIC_SUCCESS_BODY,
  DEFAULT_DATABASE_ID,
  DEFAULT_USER_PROFILES_TABLE_ID,
  readExecutionBody,
  parseBody,
  normalizeEmail,
  isPlausibleEmail,
  isAllowedDeepLink,
  validateResetInput,
  publicResponse,
  genericSuccessResponse,
  resetAudience,
  isCoachAccount,
  shouldSendReset,
  padDelayMs,
  maskEmail,
  redactSecrets,
  timestampsFromPrefs,
  decideCooldown,
  mergeResetPrefs,
  buildResetRedirect,
  readServerKey,
  parseTemplateId,
  isConfirmRequest,
  validateConfirmInput,
  tokenLifetimeState,
  classifyTokenExchange,
  decideConfirm,
  confirmInvalidResponse,
  confirmExchangeResponse,
  confirmWriteResponse,
  redactConfirmText,
};
