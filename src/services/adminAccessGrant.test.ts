import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { activeGrantFromServerCheck, requestServerConfirmedAdminAccess } from './adminAccessGrant';

const confirmed = {
  success: true,
  serverConfirmed: true,
  active: true,
  codeId: 'code-1',
  code: 'AAC-PILOT',
  userId: 'user-1',
  redeemedAt: '2026-01-01T00:00:00.000Z',
  accessExpiresAt: '2026-12-31T00:00:00.000Z',
  status: 'active',
};

describe('activeGrantFromServerCheck', () => {
  it('accepts a server-confirmed unexpired grant', () => {
    const grant = activeGrantFromServerCheck(confirmed, Date.parse('2026-06-01T00:00:00.000Z'));
    assert.equal(grant?.codeId, 'code-1');
    assert.equal(grant?.status, 'active');
    assert.equal(grant?.accessExpiresAt, '2026-12-31T00:00:00.000Z');
  });

  it('accepts a confirmed grant with no expiry', () => {
    const grant = activeGrantFromServerCheck(
      { ...confirmed, accessExpiresAt: null },
      Date.parse('2026-06-01T00:00:00.000Z')
    );
    assert.equal(grant?.codeId, 'code-1');
    assert.equal(grant?.accessExpiresAt, undefined);
  });

  it('rejects a forged redemption row that merely points at a real code', () => {
    const forgedRow = {
      $id: 'forged',
      codeId: 'code-1',
      code: 'AAC-PILOT',
      userId: 'user-1',
      redeemedAt: '2026-01-01T00:00:00.000Z',
      accessExpiresAt: '2099-01-01T00:00:00.000Z',
      status: 'active',
      success: true,
    };
    assert.equal(activeGrantFromServerCheck(forgedRow, Date.parse('2026-06-01T00:00:00.000Z')), null);
  });

  it('rejects an unconfirmed, inactive, expired, or incomplete payload', () => {
    const now = Date.parse('2026-06-01T00:00:00.000Z');
    assert.equal(activeGrantFromServerCheck({ ...confirmed, serverConfirmed: false }, now), null);
    assert.equal(activeGrantFromServerCheck({ ...confirmed, active: false }, now), null);
    assert.equal(activeGrantFromServerCheck({ ...confirmed, success: false }, now), null);
    assert.equal(activeGrantFromServerCheck({ ...confirmed, status: 'revoked' }, now), null);
    assert.equal(
      activeGrantFromServerCheck({ ...confirmed, accessExpiresAt: '2026-01-02T00:00:00.000Z' }, now),
      null
    );
    assert.equal(activeGrantFromServerCheck({ ...confirmed, userId: '' }, now), null);
    assert.equal(activeGrantFromServerCheck(null, now), null);
  });
});

describe('requestServerConfirmedAdminAccess', () => {
  it('calls the redeem function check action and does not read rows itself', async () => {
    const calls: Array<{ functionId: string; body: string }> = [];
    const grant = await requestServerConfirmedAdminAccess({
      functionId: 'redeem-access-code',
      createJWT: async () => ({ jwt: 'jwt-1' }),
      createExecution: async (args) => {
        calls.push({ functionId: args.functionId, body: args.body });
        return {
          responseStatusCode: 200,
          responseBody: JSON.stringify(confirmed),
        };
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].functionId, 'redeem-access-code');
    assert.deepEqual(JSON.parse(calls[0].body), { action: 'check', jwt: 'jwt-1' });
    assert.equal(grant?.userId, 'user-1');
  });

  it('fails closed when the function reports no grant, errors, or the id is missing', async () => {
    const noGrant = await requestServerConfirmedAdminAccess({
      functionId: 'redeem-access-code',
      createJWT: async () => ({ jwt: 'jwt-1' }),
      createExecution: async () => ({
        responseBody: JSON.stringify({ success: true, serverConfirmed: true, active: false }),
      }),
    });
    assert.equal(noGrant, null);

    const thrown = await requestServerConfirmedAdminAccess({
      functionId: 'redeem-access-code',
      createJWT: async () => {
        throw new Error('no session');
      },
      createExecution: async () => {
        throw new Error('should not be called');
      },
    });
    assert.equal(thrown, null);

    const missing = await requestServerConfirmedAdminAccess({
      functionId: '',
      createJWT: async () => {
        throw new Error('should not be called');
      },
      createExecution: async () => {
        throw new Error('should not be called');
      },
    });
    assert.equal(missing, null);

    const badJson = await requestServerConfirmedAdminAccess({
      functionId: 'redeem-access-code',
      createJWT: async () => ({ jwt: 'jwt-1' }),
      createExecution: async () => ({ responseBody: 'not-json' }),
    });
    assert.equal(badJson, null);
  });
});
