import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  probeEntitlement,
  sharedAccessActiveAfterRefresh,
  sharedAccessStatusAfterLookupFailure,
  storedSubscriptionBlocksSharedAccess,
  subscriptionStatusToPersist,
  type EntitlementProbeDeps,
} from './subscriptionStatusSync';

async function persistedStatus(deps: EntitlementProbeDeps) {
  const probe = await probeEntitlement(deps);
  return subscriptionStatusToPersist(probe);
}

describe('subscription status persistence', () => {
  it('leaves the stored status unchanged when RevenueCat throws', async () => {
    const status = await persistedStatus({
      ensureConfigured: async () => {
        throw new Error('RevenueCat configure failed');
      },
      fetchCustomerInfo: async () => {
        throw new Error('fetch should not run');
      },
    });
    assert.equal(status, null);

    const fetchStatus = await persistedStatus({
      ensureConfigured: async () => true,
      fetchCustomerInfo: async () => {
        throw new Error('getCustomerInfo failed');
      },
    });
    assert.equal(fetchStatus, null);
  });

  it('leaves the stored status unchanged when the RevenueCat check times out', async () => {
    const status = await persistedStatus({
      ensureConfigured: async () => true,
      fetchCustomerInfo: () => new Promise(() => {}),
      timeoutMs: 20,
    });
    assert.equal(status, null);
  });

  it('leaves the stored status unchanged when RevenueCat is unconfigured', async () => {
    let fetched = false;
    const status = await persistedStatus({
      ensureConfigured: async () => false,
      fetchCustomerInfo: async () => {
        fetched = true;
        return { hasActiveEntitlement: false };
      },
    });
    assert.equal(status, null);
    assert.equal(fetched, false);
  });

  it('persists inactive only for a confirmed response with no active entitlement', async () => {
    const status = await persistedStatus({
      ensureConfigured: async () => true,
      fetchCustomerInfo: async () => ({ hasActiveEntitlement: false }),
    });
    assert.equal(status, 'inactive');
  });

  it('persists active for a confirmed response with an active entitlement', async () => {
    const status = await persistedStatus({
      ensureConfigured: async () => true,
      fetchCustomerInfo: async () => ({ hasActiveEntitlement: true }),
    });
    assert.equal(status, 'active');
  });

  it('blocks shared access only when the stored flag is inactive', () => {
    assert.equal(storedSubscriptionBlocksSharedAccess('inactive'), true);
    assert.equal(storedSubscriptionBlocksSharedAccess('active'), false);
    assert.equal(storedSubscriptionBlocksSharedAccess(undefined), false);
    assert.equal(storedSubscriptionBlocksSharedAccess(null), false);
  });
});

describe('shared access refresh during an unreachable check', () => {
  it('keeps access when the lookup is unavailable and clears it when none is confirmed', () => {
    assert.equal(sharedAccessActiveAfterRefresh(true, 'unavailable'), true);
    assert.equal(sharedAccessActiveAfterRefresh(false, 'unavailable'), false);
    assert.equal(sharedAccessActiveAfterRefresh(true, 'none'), false);
    assert.equal(sharedAccessActiveAfterRefresh(true, 'active'), true);
  });

  it('still revokes when a later lookup fails after a confirmed inactive inviter', () => {
    assert.equal(sharedAccessStatusAfterLookupFailure(true), 'none');
    assert.equal(sharedAccessStatusAfterLookupFailure(false), 'unavailable');
  });
});

describe('subscription status write is wired off the confirmed probe', () => {
  const root = process.cwd();

  it('persists profile status from a confirmed probe result only', () => {
    const store = fs.readFileSync(path.join(root, 'src/store/subscriptionStore.ts'), 'utf8');
    const profile = fs.readFileSync(path.join(root, 'src/services/userProfile.service.ts'), 'utf8');
    const checkStart = store.indexOf('checkSubscription: async');
    const checkEnd = store.indexOf('purchaseSubscription: async');
    const checkBody = store.slice(checkStart, checkEnd);

    assert.ok(checkStart >= 0 && checkEnd > checkStart);
    assert.match(checkBody, /probeCurrentEntitlement\(/);
    assert.match(checkBody, /subscriptionStatusToPersist\(probe\)/);
    assert.match(checkBody, /probe\.kind !== 'confirmed'/);
    assert.doesNotMatch(checkBody, /persistConfirmedSubscriptionStatus\(isSubscribed\)/);
    assert.match(profile, /subscription_status: status/);
    assert.doesNotMatch(profile, /isSubscribed \? 'active' : 'inactive'/);
  });

  it('does not clear shared access when the refresh cannot finish', () => {
    const store = fs.readFileSync(path.join(root, 'src/store/sharedAccessStore.ts'), 'utf8');
    const invitation = fs.readFileSync(path.join(root, 'src/services/invitation.service.ts'), 'utf8');
    const refreshStart = store.indexOf('refreshSharedAccess: async');
    const refreshEnd = store.indexOf('markSharedAccessUpgraded: async');
    const refreshBody = store.slice(refreshStart, refreshEnd);

    assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
    assert.match(refreshBody, /resolveSharedAccessForCurrentUser/);
    assert.match(refreshBody, /lookup\.status === 'unavailable'/);
    assert.match(refreshBody, /sharedAccessActiveAfterRefresh\(get\(\)\.isSharedAccessActive, 'unavailable'\)/);
    const shareLogic = fs.readFileSync(
      path.join(root, 'functions/invitation-access/src/logic.js'),
      'utf8'
    );
    assert.match(shareLogic, /subscription_status === 'inactive'/);
    assert.match(shareLogic, /readFailed \|\| !isRecord\(profile\)/);
    assert.match(invitation, /shareDecisionFromExecution/);
    assert.doesNotMatch(invitation, /getUserProfileByAuthId\(invitation\.inviterId\)/);
    assert.doesNotMatch(refreshBody, /getUserProfileByAuthId/);
    assert.match(refreshBody, /lookup\.inviterName/);
  });
});
