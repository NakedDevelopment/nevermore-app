const crypto = require('crypto');

// Server-only pepper. It is not read from the client env and must not be
// copied into src/. A signed-in user who can insert redemption rows cannot
// produce a matching HMAC without this value, which ships only inside the
// deployed function.
const GRANT_SIGNING_KEY = 'nevermore.redeem-access-code.grant.v1';

function signGrant(fields) {
  const payload = [
    fields.userId,
    fields.codeId,
    fields.redeemedAt,
    fields.accessExpiresAt || '',
    fields.status,
  ].join('\n');
  return crypto.createHmac('sha256', GRANT_SIGNING_KEY).update(payload).digest('hex');
}

/** Value stored in access_code_redemptions.code. Fixed length (67). */
function signedCodeValue(fields) {
  return `v1.${signGrant(fields)}`;
}

function macEquals(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Returns the grant fields when `row` was produced by this function for
 * `userId` and is still active. Unsigned rows, tampered fields, other
 * users, revoked status, and expired windows return null.
 */
function verifyRedemptionRow(row, userId, nowMs) {
  if (!row || row.userId !== userId || row.status !== 'active') {
    return null;
  }
  if (typeof row.code !== 'string' || !row.code.startsWith('v1.')) {
    return null;
  }
  const mac = row.code.slice(3);
  const expected = signGrant({
    userId: row.userId,
    codeId: row.codeId,
    redeemedAt: row.redeemedAt,
    accessExpiresAt: row.accessExpiresAt,
    status: row.status,
  });
  if (!macEquals(mac, expected)) {
    return null;
  }
  if (row.accessExpiresAt && new Date(row.accessExpiresAt).getTime() <= nowMs) {
    return null;
  }
  return {
    codeId: row.codeId,
    userId: row.userId,
    redeemedAt: row.redeemedAt,
    accessExpiresAt: row.accessExpiresAt || null,
    status: 'active',
  };
}

/** True when the row claims to be server-signed, even if the mac is wrong or the grant expired. */
function hasSignaturePrefix(row) {
  return !!row && typeof row.code === 'string' && /^v1\.[0-9a-f]{64}$/.test(row.code);
}

module.exports = {
  signedCodeValue,
  verifyRedemptionRow,
  hasSignaturePrefix,
};
