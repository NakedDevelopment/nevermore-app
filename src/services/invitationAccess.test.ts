import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveInviteTokenWithRetry } from '../navigation/inviteLink';
import {
  acceptedInvitationFromExecution,
  coachEligibilityFromExecution,
  invitationLookupFromExecution,
  shareDecisionFromExecution,
} from './invitationAccessClient';
import { coachEligibilityFromExecution as adminCoachEligibility } from '../../admin/src/lib/invitationAccess';

const require = createRequire(import.meta.url);
const logic = require('../../functions/invitation-access/src/logic.js');

const root = process.cwd();

describe('invitation-access decisions', () => {
  it('reads the server key from the environment and has no built-in key', () => {
    assert.equal(logic.readServerKey({ envKey: '', headerKey: '' }), '');
    assert.equal(logic.readServerKey({ envKey: '  env-key  ', headerKey: 'header-key' }), 'env-key');
    assert.equal(logic.readServerKey({ envKey: '', headerKey: ' header-key ' }), 'header-key');

    const main = fs.readFileSync(path.join(root, 'functions/invitation-access/src/main.js'), 'utf8');
    assert.match(main, /process\.env\.APPWRITE_API_KEY/);
    assert.match(main, /x-appwrite-key/);
    assert.match(main, /readServerKey/);
    assert.match(main, /logic\.DEFAULT_DATABASE_ID/);
    assert.doesNotMatch(main, /setKey\(\s*['"]/);
    assert.equal(logic.DEFAULT_DATABASE_ID.length > 0, true);

    const config = JSON.parse(fs.readFileSync(path.join(root, 'appwrite.config.json'), 'utf8'));
    const fn = config.functions.find((entry: { $id?: string }) => entry.$id === 'invitation-access');
    assert.equal(fn.$id, 'invitation-access');
    assert.deepEqual(fn.scopes, ['rows.read', 'rows.write', 'users.read']);
  });

  it('returns only the lookup fields the client needs', () => {
    const view = logic.publicInvitationView({
      invitationToken: 'NM-7X4K92',
      status: 'pending',
      expiresAt: '2099-01-01T00:00:00.000Z',
      email: 'invitee@example.com',
      inviterId: 'inviter-1',
      inviteeId: 'invitee-1',
    });
    assert.deepEqual(view, {
      invitationToken: 'NM-7X4K92',
      status: 'pending',
      expiresAt: '2099-01-01T00:00:00.000Z',
    });
    assert.equal('email' in view, false);
    assert.equal('inviterId' in view, false);
  });

  it('accepts only a pending invitation and adds invitee read without dropping inviter permissions', () => {
    const pending = { status: 'pending', inviterId: 'inviter-1', $id: 'row-1', invitationToken: 'NM-7X4K92' };
    assert.equal(logic.acceptRejection(pending, Date.parse('2026-01-01T00:00:00.000Z')), null);
    assert.equal(logic.acceptRejection({ status: 'accepted' }, Date.now()), 'accepted');
    assert.equal(
      logic.acceptRejection({ status: 'pending', expiresAt: '2020-01-01T00:00:00.000Z' }, Date.parse('2026-01-01T00:00:00.000Z')),
      'expired'
    );

    const permissions = logic.permissionsAfterAccept(
      ['read("user:inviter-1")', 'update("user:inviter-1")'],
      'inviter-1',
      'invitee-1'
    );
    assert.ok(permissions.includes('read("user:invitee-1")'));
    assert.ok(permissions.includes('read("user:inviter-1")'));
    assert.ok(permissions.includes('update("user:inviter-1")'));
    assert.ok(permissions.includes('delete("user:inviter-1")'));

    const again = logic.permissionsAfterAccept(permissions, 'inviter-1', 'invitee-1');
    assert.equal(again.filter((entry: string) => entry === 'read("user:invitee-1")').length, 1);
  });

  it('fails closed when the inviter profile is missing, unreadable, or inactive', () => {
    assert.deepEqual(logic.decideShareAccess(null, false), { canShare: false, inviterName: null });
    assert.deepEqual(logic.decideShareAccess(null, true), { canShare: false, inviterName: null });
    assert.deepEqual(
      logic.decideShareAccess({ subscription_status: 'inactive', nickname: 'Ada' }, false),
      { canShare: false, inviterName: null }
    );
    assert.deepEqual(
      logic.decideShareAccess({ subscription_status: 'active', nickname: ' Ada ' }, false),
      { canShare: true, inviterName: 'Ada' }
    );
    assert.equal(logic.decideShareAccess({ full_name: 'Grace' }, false).canShare, true);
    assert.equal(
      logic.decideShareAccess({}, false).inviterName,
      logic.SHARE_NAME_FALLBACK
    );
  });

  const now = Date.parse('2026-06-01T00:00:00.000Z');
  const future = '2026-12-01T00:00:00.000Z';
  const past = '2026-01-01T00:00:00.000Z';
  const inactive = { subscription_status: 'inactive', nickname: 'Ada' };
  const paying = { subscription_status: 'active', nickname: 'Ada' };

  function lookup(rows: Array<Record<string, unknown>>, readFailed = false) {
    return { readFailed, rows, nowMs: now };
  }

  it('C1: an active access-code redemption can share even when subscription_status is inactive', () => {
    assert.equal(logic.accessCodeRedemptionIsActive({ status: 'active' }, now), true);
    assert.equal(logic.accessCodeRedemptionIsActive({ status: 'active', accessExpiresAt: null }, now), true);
    assert.equal(logic.accessCodeRedemptionIsActive({ status: 'active', accessExpiresAt: future }, now), true);

    for (const rows of [
      [{ status: 'active', userId: 'inviter-1' }],
      [{ status: 'active', accessExpiresAt: null }],
      [{ status: 'revoked' }, { status: 'active', accessExpiresAt: future }],
    ]) {
      assert.deepEqual(
        logic.decideShareAccess(inactive, false, lookup(rows)),
        { canShare: true, inviterName: 'Ada' }
      );
    }

    const main = fs.readFileSync(path.join(root, 'functions/invitation-access/src/main.js'), 'utf8');
    assert.match(main, /access_code_redemptions/);
    assert.match(main, /Query\.equal\('userId', inviter\)/);
    assert.match(main, /decideShareAccess\(profile, readFailed, redemptionLookup\)/);
    assert.doesNotMatch(main, /payload\.subscription_status/);
  });

  it('C4: an expired or revoked grant with no RevenueCat entitlement cannot share', () => {
    assert.equal(logic.accessCodeRedemptionIsActive({ status: 'active', accessExpiresAt: past }, now), false);
    assert.equal(
      logic.accessCodeRedemptionIsActive({ status: 'active', accessExpiresAt: new Date(now).toISOString() }, now),
      false
    );
    assert.equal(logic.accessCodeRedemptionIsActive({ status: 'revoked', accessExpiresAt: future }, now), false);

    assert.deepEqual(
      logic.decideShareAccess(inactive, false, lookup([{ status: 'active', accessExpiresAt: past }])),
      { canShare: false, inviterName: null }
    );
    assert.deepEqual(
      logic.decideShareAccess(inactive, false, lookup([{ status: 'revoked', accessExpiresAt: future }])),
      { canShare: false, inviterName: null }
    );
    assert.equal(
      logic.decideShareAccess({ nickname: 'Ada' }, false, lookup([{ status: 'active', accessExpiresAt: past }])).canShare,
      false
    );
    assert.deepEqual(
      logic.decideShareAccess(null, false, lookup([{ status: 'active' }])),
      { canShare: false, inviterName: null }
    );
  });

  it('C5: RevenueCat subscribers still share, and lapsed ones still do not, with or without old redemptions', () => {
    assert.deepEqual(
      logic.decideShareAccess(paying, false, lookup([])),
      { canShare: true, inviterName: 'Ada' }
    );
    assert.deepEqual(
      logic.decideShareAccess(paying, false, lookup([{ status: 'revoked' }, { status: 'active', accessExpiresAt: past }])),
      { canShare: true, inviterName: 'Ada' }
    );
    assert.deepEqual(
      logic.decideShareAccess(inactive, false, lookup([])),
      { canShare: false, inviterName: null }
    );
    assert.deepEqual(
      logic.decideShareAccess(inactive, false, { readFailed: true, rows: [], nowMs: now }),
      { canShare: false, inviterName: null }
    );
    assert.equal(
      logic.decideShareAccess(paying, false, { readFailed: true, rows: [], nowMs: now }).canShare,
      true
    );
    assert.equal(logic.decideShareAccess({ full_name: 'Grace' }, false, lookup([])).canShare, true);
  });

  it('treats a coach as the Auth user whose profile type is coach', () => {
    const account = { $id: 'auth-1', email: 'coach@example.com' };
    assert.equal(logic.isCoachAccount(account, { auth_id: 'auth-1', type: 'coach' }), true);
    assert.equal(logic.isCoachAccount(account, { auth_id: 'auth-1', type: 'patient' }), false);
    assert.equal(logic.isCoachAccount(account, { auth_id: 'someone-else', type: 'coach' }), false);
    assert.equal(logic.isCoachAccount(null, { auth_id: 'auth-1', type: 'coach' }), false);
    assert.equal(logic.isCoachAccount(account, null), false);
    assert.equal(logic.normalizeEmail('  Coach@Example.com '), 'coach@example.com');
  });

  it('plans an additive idempotent invitee-read backfill and defaults to dry-run', () => {
    assert.equal(logic.backfillMode([]), 'dry-run');
    assert.equal(logic.backfillMode(['--apply']), 'apply');

    const plan = logic.planInviteeReadBackfill([
      { $id: 'no-invitee', inviteeId: '', $permissions: [] },
      { $id: 'already', inviteeId: 'user-1', $permissions: ['read("user:user-1")', 'read("user:inviter")'] },
      { $id: 'needs', inviteeId: 'user-2', $permissions: ['read("user:inviter")'] },
    ], 'dry-run');

    assert.equal(plan.mode, 'dry-run');
    assert.deepEqual(plan.changes, [{
      rowId: 'needs',
      inviteeId: 'user-2',
      permissions: ['read("user:inviter")', 'read("user:user-2")'],
    }]);

    const applied = logic.planInviteeReadBackfill(plan.changes.map((change: { rowId: string; inviteeId: string; permissions: string[] }) => ({
      $id: change.rowId,
      inviteeId: change.inviteeId,
      $permissions: change.permissions,
    })), 'apply');
    assert.equal(applied.mode, 'apply');
    assert.deepEqual(applied.changes, []);
  });
});

describe('invitation-access client switch', () => {
  it('throws on a failed lookup and returns null for not_found', () => {
    assert.equal(
      invitationLookupFromExecution({
        responseStatusCode: 404,
        responseBody: JSON.stringify({ success: false, reason: 'not_found' }),
      }),
      null
    );
    assert.throws(
      () => invitationLookupFromExecution({
        responseStatusCode: 500,
        responseBody: JSON.stringify({ success: false, message: 'Failed to look up invitation' }),
      }),
      /Failed to look up invitation/
    );
    assert.throws(
      () => invitationLookupFromExecution({ responseStatusCode: 500, responseBody: 'not-json' }),
      /Failed to look up invitation/
    );
  });

  it('counts a thrown lookup as a retryable invite-link failure', async () => {
    let lookups = 0;
    const outcome = await resolveInviteTokenWithRetry('legacy-token', {
      classifyCode: async () => {
        throw new Error('classify should not run');
      },
      getInvitationByToken: async () => {
        lookups += 1;
        return invitationLookupFromExecution({
          responseStatusCode: 500,
          responseBody: JSON.stringify({ success: false, message: 'Failed to look up invitation' }),
        });
      },
      delay: async () => {},
      maxAttempts: 3,
      retryDelaysMs: [0, 0],
    });
    assert.equal(lookups, 3);
    assert.equal(outcome.status, 'thrown');
  });

  it('denies sharing unless the function explicitly allows it', () => {
    assert.deepEqual(
      shareDecisionFromExecution({
        responseStatusCode: 200,
        responseBody: JSON.stringify({ success: true, canShare: false, inviterName: null }),
      }),
      { kind: 'deny' }
    );
    assert.deepEqual(
      shareDecisionFromExecution({ responseStatusCode: 500, responseBody: '' }),
      { kind: 'unknown' }
    );
    assert.equal(
      shareDecisionFromExecution({
        responseStatusCode: 200,
        responseBody: JSON.stringify({ success: true, canShare: true, inviterName: 'Ada' }),
      }).kind,
      'allow'
    );
  });

  it('accepts only a successful function body', () => {
    const accepted = acceptedInvitationFromExecution({
      responseStatusCode: 200,
      responseBody: JSON.stringify({
        success: true,
        invitation: {
          $id: 'row-1',
          inviterId: 'inviter-1',
          invitationToken: 'NM-7X4K92',
          status: 'accepted',
          inviteeId: 'invitee-1',
          acceptedAt: '2026-01-01T00:00:00.000Z',
          email: 'hidden@example.com',
        },
      }),
    });
    assert.equal(accepted.inviteeId, 'invitee-1');
    assert.equal(accepted.email, '');
    assert.throws(
      () => acceptedInvitationFromExecution({
        responseStatusCode: 401,
        responseBody: JSON.stringify({ success: false, message: 'Invalid or expired session' }),
      }),
      /Invalid or expired session/
    );
  });

  it('blocks admin recovery only when the function says the email is not a coach', () => {
    const ineligible = {
      responseStatusCode: 200,
      responseBody: JSON.stringify({ success: true, eligible: false }),
    };
    assert.equal(coachEligibilityFromExecution(ineligible), 'ineligible');
    assert.equal(adminCoachEligibility(ineligible), 'ineligible');
    assert.equal(
      coachEligibilityFromExecution({
        responseStatusCode: 200,
        responseBody: JSON.stringify({ success: true, eligible: true }),
      }),
      'eligible'
    );
    assert.equal(
      adminCoachEligibility({ responseStatusCode: 500, responseBody: '{"success":false}' }),
      'skip'
    );
  });

  it('wires the client and admin callers to the function', () => {
    const invitation = fs.readFileSync(path.join(root, 'src/services/invitation.service.ts'), 'utf8');
    const lookupStart = invitation.indexOf('async getInvitationByToken');
    const lookupEnd = invitation.indexOf('async getMyInvitations');
    const lookup = invitation.slice(lookupStart, lookupEnd);
    assert.match(lookup, /action: 'lookupInvitation'/);
    assert.match(lookup, /invitationLookupFromExecution/);
    assert.doesNotMatch(lookup, /catch/);
    assert.doesNotMatch(lookup, /listRows/);

    const acceptStart = invitation.indexOf('async acceptInvitation(');
    const acceptEnd = invitation.indexOf('async expireInvitation');
    const accept = invitation.slice(acceptStart, acceptEnd);
    assert.match(accept, /action: 'acceptInvitation'/);
    assert.match(accept, /account\.createJWT/);
    assert.doesNotMatch(accept, /updateInvitationWithFallback/);
    assert.doesNotMatch(accept, /updateRow/);

    const createStart = invitation.indexOf('private async createInvitationRow');
    const createEnd = invitation.indexOf('private isExpired');
    const create = invitation.slice(createStart, createEnd);
    assert.match(create, /Permission\.read\(Role\.user\(inviterId\)\)/);
    assert.match(create, /inviterProfileId/);
    assert.doesNotMatch(create, /expiresAt/);

    const createCallStart = invitation.indexOf('const resolvedProfileId');
    const createCallEnd = invitation.indexOf('try {\n        await this.sendInvitationEmail');
    const createCall = invitation.slice(createCallStart, createCallEnd);
    assert.match(createCall, /inviterProfileId: resolvedProfileId/);
    assert.doesNotMatch(createCall, /expiresAt/);

    const profile = fs.readFileSync(path.join(root, 'src/services/userProfile.service.ts'), 'utf8');
    const profileCreateStart = profile.indexOf('async createUserProfile');
    const profileCreateEnd = profile.indexOf('async ensureTrialStarted');
    const profileCreate = profile.slice(profileCreateStart, profileCreateEnd);
    assert.match(profileCreate, /Permission\.read\(Role\.user\(auth_id\)\)/);
    assert.match(profileCreate, /Permission\.update\(Role\.user\(auth_id\)\)/);
    assert.match(profileCreate, /Permission\.delete\(Role\.user\(auth_id\)\)/);

    const store = fs.readFileSync(path.join(root, 'src/store/sharedAccessStore.ts'), 'utf8');
    assert.doesNotMatch(store, /userProfileService/);
    assert.match(store, /lookup\.inviterName/);

    const auth = fs.readFileSync(path.join(root, 'src/store/authStore.ts'), 'utf8');
    const redeem = auth.slice(auth.indexOf('async function redeemPendingCodeIfAny'), auth.indexOf('interface AuthState'));
    assert.match(redeem, /codeRedemptionService\.redeemCode/);
    const redemption = fs.readFileSync(path.join(root, 'src/services/codeRedemption.service.ts'), 'utf8');
    assert.match(redemption, /invitationService\.acceptInvitation/);

    const screen = fs.readFileSync(path.join(root, 'src/navigation/screens/RedeemInviteCode.tsx'), 'utf8');
    assert.match(screen, /resolveInviteTokenWithRetry/);
    assert.match(screen, /getInvitationByToken: \(value\) => invitationService\.getInvitationByToken\(value\)/);

    const main = fs.readFileSync(path.join(root, 'functions/invitation-access/src/main.js'), 'utf8');
    const coachStart = main.indexOf('async function coachEmailEligible');
    const coach = main.slice(coachStart);
    assert.match(coach, /users\.list/);
    assert.match(coach, /Query\.equal\('email', normalized\)/);
    assert.match(coach, /Query\.equal\('auth_id', account\.\$id\)/);
    assert.match(coach, /isCoachAccount/);
    assert.doesNotMatch(coach, /emailField/);
    assert.doesNotMatch(coach, /type', 'coach'/);

    const upgradedStart = invitation.indexOf('async markInvitationUpgraded');
    const upgradedEnd = invitation.indexOf('async getActiveSharedInvitationForCurrentUser');
    const upgraded = invitation.slice(upgradedStart, upgradedEnd);
    assert.doesNotMatch(upgraded, /deleteInvitation/);
    assert.doesNotMatch(upgraded, /deleteRow/);

    const cleanupStart = invitation.indexOf('Failed to create invitation');
    const cleanup = invitation.slice(invitation.indexOf('deleteOwnInvitationRow'), cleanupStart);
    assert.match(cleanup, /deleteOwnInvitationRow/);
    assert.doesNotMatch(cleanup, /deleteRow/);

    const revokeStart = invitation.indexOf('async revokeInvitation');
    const revokeEnd = invitation.indexOf('async markInvitationUpgraded');
    const revoke = invitation.slice(revokeStart, revokeEnd);
    assert.match(revoke, /deleteInvitation\(invitationId\)/);

    const ownDelete = invitation.slice(invitation.indexOf('private async deleteOwnInvitationRow'));
    assert.match(ownDelete, /row\.inviterId !== currentUser\.\$id/);
    assert.match(ownDelete, /You can only remove your own invitations/);
    const guard = ownDelete.indexOf('row.inviterId !== currentUser.$id');
    const deleteCall = ownDelete.indexOf('tablesDB.deleteRow');
    assert.ok(guard >= 0 && deleteCall > guard);

    const admin = fs.readFileSync(path.join(root, 'admin/src/lib/auth.ts'), 'utf8');
    const gateStart = admin.indexOf('const assertCoachEmailForAdminRecovery');
    const gateEnd = admin.indexOf('export const createPasswordRecovery');
    const gate = admin.slice(gateStart, gateEnd);
    assert.match(gate, /coachEmailEligible/);
    assert.match(gate, /resolveAdminAppwriteId\(\s*'VITE_APPWRITE_INVITATION_ACCESS_FUNCTION_ID'/);
    assert.doesNotMatch(gate, /listRows/);

    const script = fs.readFileSync(path.join(root, 'scripts/backfill-invitation-invitee-read.mjs'), 'utf8');
    assert.match(script, /backfillMode/);
    assert.match(script, /--apply/);
    assert.match(script, /permissions: change\.permissions/);
  });
});
