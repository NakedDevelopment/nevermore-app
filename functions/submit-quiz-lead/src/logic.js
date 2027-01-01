/**
 * Pure decisions for submit-quiz-lead. No Appwrite client, no network,
 * and no secrets live here.
 */

const MAX_BODY_BYTES = 10 * 1024;
const EMAIL_MAX_CHARACTERS = 320;
const PHONE_MAX_CHARACTERS = 40;
const RESULT_MAX_CHARACTERS = 500;
const POV_MAX_CHARACTERS = 200;
const UTM_MAX_CHARACTERS = 200;
const FBCLID_MAX_CHARACTERS = 500;

const DEFAULT_DATABASE_ID = '6912007500389741ee0f';
const DEFAULT_COLLECTION_ID = 'quiz_leads';
const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'https://nevermoreapp.com',
  'https://www.nevermoreapp.com',
]);

const HONEYPOT_FIELDS = Object.freeze(['website', 'honeypot', 'company_website']);

const OPTIONAL_STRING_LIMITS = Object.freeze({
  phone: PHONE_MAX_CHARACTERS,
  result: RESULT_MAX_CHARACTERS,
  pov: POV_MAX_CHARACTERS,
  utm_source: UTM_MAX_CHARACTERS,
  utm_medium: UTM_MAX_CHARACTERS,
  utm_campaign: UTM_MAX_CHARACTERS,
  fbclid: FBCLID_MAX_CHARACTERS,
});

function isRecord(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPlainObject(value) {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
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

function requestMethod(req) {
  const method = req && typeof req.method === 'string' ? req.method.trim().toUpperCase() : '';
  return method || 'POST';
}

function bodyByteLength(raw) {
  if (typeof raw === 'string') return Buffer.byteLength(raw, 'utf8');
  if (raw == null) return 0;
  try {
    return Buffer.byteLength(JSON.stringify(raw), 'utf8');
  } catch {
    return MAX_BODY_BYTES + 1;
  }
}

function readExecutionBody(req) {
  const bodyText = req && req.bodyText;
  if (typeof bodyText === 'string' && bodyText !== '') return bodyText;
  if (!req) return undefined;
  return req.body;
}

function parseFormEncoded(raw) {
  if (typeof raw !== 'string') return { ok: false };
  try {
    const params = new URLSearchParams(raw);
    const payload = {};
    for (const [key, value] of params.entries()) {
      payload[key] = value;
    }
    return { ok: true, payload };
  } catch {
    return { ok: false };
  }
}

function parseJsonBody(raw) {
  if (isPlainObject(raw)) {
    return { ok: true, payload: raw };
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false };
  }
  try {
    const payload = JSON.parse(raw);
    if (!isPlainObject(payload)) return { ok: false };
    return { ok: true, payload };
  } catch {
    return { ok: false };
  }
}

function parseBody(raw, contentType) {
  const type = typeof contentType === 'string' ? contentType.toLowerCase() : '';
  if (type.includes('application/x-www-form-urlencoded')) {
    if (isPlainObject(raw)) return { ok: true, payload: raw };
    return parseFormEncoded(typeof raw === 'string' ? raw : '');
  }
  const json = parseJsonBody(raw);
  if (json.ok) return json;
  if (typeof raw === 'string' && raw.includes('=') && !raw.trim().startsWith('{')) {
    return parseFormEncoded(raw);
  }
  return { ok: false };
}

function trimTo(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

function isPlausibleEmail(email) {
  if (typeof email !== 'string' || email.length === 0 || email.length > EMAIL_MAX_CHARACTERS) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function parseScore(value) {
  if (value == null || value === '') return { ok: true, score: undefined };
  const number = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(number)) return { ok: false };
  return { ok: true, score: number };
}

function honeypotFilled(payload) {
  if (!isRecord(payload)) return false;
  for (const field of HONEYPOT_FIELDS) {
    const value = payload[field];
    if (typeof value === 'string' && value.trim() !== '') return true;
    if (typeof value === 'number' && Number.isFinite(value)) return true;
  }
  return false;
}

function normalizeOrigin(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.toLowerCase();
  return `https://${trimmed.toLowerCase()}`;
}

function allowedOrigins(envValue) {
  const raw = typeof envValue === 'string' ? envValue.trim() : '';
  const parts = raw
    ? raw.split(',').map((part) => normalizeOrigin(part)).filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS.slice();
  return parts.length > 0 ? parts : DEFAULT_ALLOWED_ORIGINS.slice();
}

function corsHeaders(origin, allowed) {
  const headers = {
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
  const normalized = normalizeOrigin(origin);
  if (normalized && allowed.includes(normalized)) {
    headers['access-control-allow-origin'] = origin.trim();
  }
  return headers;
}

function originAllowed(origin, allowed) {
  const normalized = normalizeOrigin(origin);
  if (!normalized) return true;
  return allowed.includes(normalized);
}

function validateLead(payload) {
  if (!isPlainObject(payload)) {
    return { ok: false, reason: 'invalid_request' };
  }
  if (honeypotFilled(payload)) {
    return { ok: false, reason: 'rejected' };
  }

  const email = trimTo(payload.email, EMAIL_MAX_CHARACTERS).toLowerCase();
  if (!isPlausibleEmail(email)) {
    return { ok: false, reason: 'invalid_email' };
  }

  const scoreResult = parseScore(payload.score);
  if (!scoreResult.ok) {
    return { ok: false, reason: 'invalid_score' };
  }

  const data = { email };
  for (const [key, max] of Object.entries(OPTIONAL_STRING_LIMITS)) {
    const value = trimTo(payload[key], max);
    if (value) data[key] = value;
  }
  if (scoreResult.score !== undefined) data.score = scoreResult.score;
  return { ok: true, data };
}

function readServerKey(source) {
  const envKey = source && typeof source.envKey === 'string' ? source.envKey.trim() : '';
  if (envKey) return envKey;
  const headerKey = source && typeof source.headerKey === 'string' ? source.headerKey.trim() : '';
  return headerKey;
}

function envString(env, key) {
  const value = env && env[key];
  return typeof value === 'string' ? value.trim() : '';
}

function functionConfig(env, headers) {
  const endpoint = envString(env, 'APPWRITE_ENDPOINT') || envString(env, 'APPWRITE_FUNCTION_API_ENDPOINT');
  const projectId = envString(env, 'APPWRITE_PROJECT_ID') || envString(env, 'APPWRITE_FUNCTION_PROJECT_ID');
  const apiKey = readServerKey({
    envKey: envString(env, 'APPWRITE_API_KEY'),
    headerKey: headerValue(headers, 'x-appwrite-key'),
  });
  const databaseId = envString(env, 'APPWRITE_DATABASE_ID') || DEFAULT_DATABASE_ID;
  const collectionId = envString(env, 'APPWRITE_QUIZ_LEADS_COLLECTION_ID') || DEFAULT_COLLECTION_ID;
  return { endpoint, projectId, apiKey, databaseId, collectionId };
}

function writeFailureLog(statusCode) {
  const code = Number.isInteger(statusCode) ? statusCode : 0;
  return `quiz lead write failed status=${code}`;
}

module.exports = {
  MAX_BODY_BYTES,
  EMAIL_MAX_CHARACTERS,
  DEFAULT_DATABASE_ID,
  DEFAULT_COLLECTION_ID,
  DEFAULT_ALLOWED_ORIGINS,
  HONEYPOT_FIELDS,
  OPTIONAL_STRING_LIMITS,
  headerValue,
  requestMethod,
  bodyByteLength,
  readExecutionBody,
  parseBody,
  isPlausibleEmail,
  honeypotFilled,
  allowedOrigins,
  corsHeaders,
  originAllowed,
  validateLead,
  readServerKey,
  functionConfig,
  writeFailureLog,
};
