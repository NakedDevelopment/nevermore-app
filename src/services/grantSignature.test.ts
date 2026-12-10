import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Stand-in for the function env var. Not a production secret.
process.env.GRANT_PEPPER = 'unit-test-only';
const { signedCodeValue, verifyRedemptionRow, hasSignaturePrefix } = require(
  '../../functions/redeem-access-code/src/grantSignature.js'
);

const fields = {
  userId: 'user-1',
  codeId: 'code-1',
  redeemedAt: '2026-01-01T00:00:00.000Z',
  accessExpiresAt: '2026-12-31T00:00:00.000Z',
  status: 'active',
};

function signedRow(overrides: Record<string, unknown> = {}) {
  const rowFields = { ...fields, ...overrides };
  return {
    ...rowFields,
    code: signedCodeValue(rowFields),
  };
}

describe('redeem-access-code grant signature', () => {
  it('accepts a row this function signed and rejects everything the client can forge', () => {
    const now = Date.parse('2026-06-01T00:00:00.000Z');
    const row = signedRow();
    const grant = verifyRedemptionRow(row, 'user-1', now);
    assert.equal(grant?.codeId, 'code-1');
    assert.equal(grant?.accessExpiresAt, fields.accessExpiresAt);
    assert.equal(hasSignaturePrefix(row), true);

    const forged = {
      userId: 'user-1',
      codeId: 'code-1',
      code: 'AAC-PILOT',
      redeemedAt: fields.redeemedAt,
      accessExpiresAt: '2099-01-01T00:00:00.000Z',
      status: 'active',
    };
    assert.equal(verifyRedemptionRow(forged, 'user-1', now), null);
    assert.equal(hasSignaturePrefix(forged), false);

    const tamperedExpiry = { ...row, accessExpiresAt: '2099-01-01T00:00:00.000Z' };
    assert.equal(verifyRedemptionRow(tamperedExpiry, 'user-1', now), null);

    const otherUser = { ...row, userId: 'user-2' };
    assert.equal(verifyRedemptionRow(otherUser, 'user-2', now), null);
    assert.equal(verifyRedemptionRow(row, 'user-2', now), null);

    const revoked = signedRow({ status: 'revoked' });
    assert.equal(verifyRedemptionRow(revoked, 'user-1', now), null);

    const expired = verifyRedemptionRow(row, 'user-1', Date.parse('2027-01-01T00:00:00.000Z'));
    assert.equal(expired, null);

    const lookalike = { ...forged, code: `v1.${'ab'.repeat(32)}` };
    assert.equal(hasSignaturePrefix(lookalike), true);
    assert.equal(verifyRedemptionRow(lookalike, 'user-1', now), null);
  });

  it('fails closed when GRANT_PEPPER is unset', () => {
    const previous = process.env.GRANT_PEPPER;
    delete process.env.GRANT_PEPPER;
    try {
      const unsigned = {
        userId: 'user-1',
        codeId: 'code-1',
        code: 'AAC-PILOT',
        redeemedAt: fields.redeemedAt,
        accessExpiresAt: fields.accessExpiresAt,
        status: 'active',
      };
      assert.equal(signedCodeValue(fields), null);
      assert.equal(verifyRedemptionRow(unsigned, 'user-1', Date.parse('2026-06-01T00:00:00.000Z')), null);
    } finally {
      process.env.GRANT_PEPPER = previous;
    }
  });

  it('treats a null accessExpiresAt as a non-expiring grant', () => {
    const row = signedRow({ accessExpiresAt: undefined });
    const grant = verifyRedemptionRow(row, 'user-1', Date.parse('2099-01-01T00:00:00.000Z'));
    assert.equal(grant?.accessExpiresAt, null);
  });
});
