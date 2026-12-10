const crypto = require('crypto');

// GRANT_PEPPER is a function environment variable only. Never commit a value.
// If it is unset, signing and verification fail closed.
function grantPepper() {
  const pepper = process.env.GRANT_PEPPER;
  if (typeof pepper !== 'string' || pepper.length === 0) {
    return null;
  }
  return pepper;
}

function isGrantPepperSet() {
  return grantPepper() !== null;
}

function signGrant(fields) {
  const pepper = grantPepper();
  if (!pepper) {
    return null;
  }
  const payload = [
    fields.userId,
    fields.codeId,
    fields.redeemedAt,
    fields.accessExpiresAt || '',
    fields.status,
  ].join('\n');
  return crypto.createHmac('sha256', pepper).update(payload).digest('hex');
}

/** Value stored in access_code_redemptions.code, or null when GRANT_PEPPER is unset. */
function signedCodeValue(fields) {
  const mac = signGrant(fields);
  if (!mac) {
    return null;
  }
  return `v1.${mac}`;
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
  if (!expected || !macEquals(mac, expected)) {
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
  isGrantPepperSet,
  signedCodeValue,
  verifyRedemptionRow,
  hasSignaturePrefix,
};
