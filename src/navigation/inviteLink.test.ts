import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DEEP_LINK_PREFIXES } from '../constants/deepLinks';
import { ScreenNames } from '../constants/ScreenNames';
import { resolveContentDeepLink } from '../utils/contentRouteGate';
import { usePendingInviteStore } from '../store/pendingInvite.store';
import {
  INVITE_CHECK_MAX_ATTEMPTS,
  INVITE_CHECK_RETRY_DELAYS_MS,
  continueShouldRecheck,
  decideInviteLink,
  invitationStatusReason,
  inviteCheckEffectKey,
  inviteTokenFieldState,
  isInvitationCodeToken,
  presentInviteCheck,
  resolveInviteToken,
  resolveInviteTokenWithRetry,
  routeAfterAuthenticatedInvite,
  shouldHoldPaywallForInviteConfirm,
  shouldRerunInviteCheck,
  withInviteLinkAttempt,
} from './inviteLink';

const HOSTS = [
  'https://app.nevermoreapp.com/invite?token=NM-7X4K92',
  'https://nevermoreapp.com/invite?token=NM-7X4K92',
  'nevermoreapp://invite?token=NM-7X4K92',
];

describe('decideInviteLink', () => {
  it('sends a token on both hosts and the app scheme to Enter Invitation Code', () => {
    for (const url of HOSTS) {
      assert.deepEqual(decideInviteLink(url), { screen: 'redeem', token: 'NM-7X4K92' });
    }
    assert.deepEqual(decideInviteLink('invite?token=legacy-token'), {
      screen: 'redeem',
      token: 'legacy-token',
    });
    assert.deepEqual(decideInviteLink('/invite?token=abc%2B1'), {
      screen: 'redeem',
      token: 'abc+1',
    });
  });

  it('never chooses the inviter screen when a token is present', () => {
    for (const url of [
      ...HOSTS,
      'https://app.nevermoreapp.com/invite?token=abc&userId=1&secret=2',
      'nevermoreapp://invite?token=abc',
    ]) {
      assert.notEqual(decideInviteLink(url).screen, 'inviter');
    }
  });

  it('keeps /invite with no token on the inviter screen', () => {
    for (const url of [
      'https://app.nevermoreapp.com/invite',
      'https://nevermoreapp.com/invite',
      'nevermoreapp://invite',
      '/invite',
      'invite',
      'invite?token=',
      'invite?token=%20',
      'https://app.nevermoreapp.com/invite?',
    ]) {
      assert.deepEqual(decideInviteLink(url), { screen: 'inviter' });
    }
  });

  it('leaves other paths alone and stays ignore for the content gate', () => {
    assert.deepEqual(decideInviteLink('https://app.nevermoreapp.com/reset-password?userId=1'), {
      screen: 'unrelated',
    });
    assert.deepEqual(decideInviteLink('nevermoreapp://home'), { screen: 'unrelated' });

    const locked = {
      isSubscribed: false,
      isSharedAccessActive: false,
      isAdminAccessActive: false,
      entitlementChecked: true,
      isOnboardingComplete: false,
      onboardingStep: ScreenNames.PERMISSION,
      onboardingSteps: [ScreenNames.PERMISSION],
    };
    for (const url of [...HOSTS, 'https://nevermoreapp.com/invite', 'invite?token=']) {
      assert.deepEqual(resolveContentDeepLink({ ...locked, path: url }), { kind: 'ignore' });
    }
  });

  it('is wired through the navigator instead of always opening Invite', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/navigation/index.tsx'), 'utf8');
    assert.match(source, /decideInviteLink\(url\)/);
    assert.match(source, /decideInviteLink\(path\)/);
    assert.match(source, /routeAfterAuthenticatedInvite/);
    assert.match(source, /shouldHoldPaywallForInviteConfirm/);
    assert.match(source, /ScreenNames\.REDEEM_INVITE_CODE/);
    assert.doesNotMatch(source, /\[ScreenNames\.INVITE\]:\s*'invite'/);
    assert.doesNotMatch(source, /path === 'invite'/);
    assert.match(source, /addListener\('state', sendToRedeem\)/);

    const screen = fs.readFileSync(
      path.join(process.cwd(), 'src/navigation/screens/RedeemInviteCode.tsx'),
      'utf8'
    );
    const resolveEffect = screen.slice(screen.indexOf('const runCheckRef'), screen.indexOf('const leaveToAuth'));
    assert.match(resolveEffect, /resolveInviteTokenWithRetry/);
    assert.match(resolveEffect, /inviteCheckEffectKey|checkKey/);
    assert.match(resolveEffect, /shouldRerunInviteCheck/);
    assert.match(resolveEffect, /AppState/);
    assert.doesNotMatch(resolveEffect, /redeemCode/);
    const navigator = fs.readFileSync(path.join(process.cwd(), 'src/navigation/index.tsx'), 'utf8');
    assert.equal(navigator.match(/withInviteLinkAttempt\(invite\.token\)/g)?.length, 2);
    assert.match(screen, /confirmIncomingCode/);
    assert.match(screen, /codeRedemptionService\.redeemCode/);
    assert.ok(DEEP_LINK_PREFIXES.includes('nevermoreapp://'));
    assert.ok(DEEP_LINK_PREFIXES.includes('https://app.nevermoreapp.com'));
    assert.ok(DEEP_LINK_PREFIXES.includes('https://nevermoreapp.com'));
  });
});

describe('resolveInviteToken', () => {
  it('prefills the canonical code and does not look up or redeem when the token is the code', async () => {
    let lookups = 0;
    const resolution = await resolveInviteToken('nm-7x4k92', {
      classifyCode: async () => ({ ok: true, kind: 'invitation', code: 'NM-7X4K92' }),
      getInvitationByToken: async () => {
        lookups += 1;
        return null;
      },
    });
    assert.equal(isInvitationCodeToken('nm-7x4k92'), true);
    assert.deepEqual(resolution, { status: 'prefill', code: 'NM-7X4K92' });
    assert.deepEqual(inviteTokenFieldState(resolution), {
      code: 'NM-7X4K92',
      errorKind: null,
      errorReason: null,
    });
    assert.equal(lookups, 0);
  });

  it('returns the screen error and an empty field for a bad code token', async () => {
    for (const reason of ['not_found', 'expired', 'accepted', 'revoked'] as const) {
      const resolution = await resolveInviteToken('NM-7X4K92', {
        classifyCode: async () => ({ ok: false, kind: 'invitation', reason }),
        getInvitationByToken: async () => {
          throw new Error('lookup should not run for a code token');
        },
      });
      assert.deepEqual(inviteTokenFieldState(resolution), {
        code: '',
        errorKind: 'invitation',
        errorReason: reason,
      });
    }
  });

  it('looks up a non-code token and prefills the invitation code', async () => {
    let seen = '';
    const resolution = await resolveInviteToken('legacy-token', {
      classifyCode: async () => {
        throw new Error('classify should not run when the token is not the code');
      },
      getInvitationByToken: async (token) => {
        seen = token;
        return { invitationToken: 'NM-7X4K92', status: 'pending', expiresAt: '2099-01-01T00:00:00.000Z' };
      },
      now: Date.parse('2026-01-01T00:00:00.000Z'),
    });
    assert.equal(seen, 'legacy-token');
    assert.deepEqual(resolution, { status: 'prefill', code: 'NM-7X4K92' });
  });

  it('maps an invalid, expired, or used lookup to an empty field', async () => {
    const now = Date.parse('2026-06-01T00:00:00.000Z');
    const cases: Array<{ row: { status: string; expiresAt?: string }; reason: string }> = [
      { row: { status: 'accepted' }, reason: 'accepted' },
      { row: { status: 'upgraded' }, reason: 'accepted' },
      { row: { status: 'revoked' }, reason: 'revoked' },
      { row: { status: 'expired' }, reason: 'expired' },
      { row: { status: 'pending', expiresAt: '2020-01-01T00:00:00.000Z' }, reason: 'expired' },
    ];
    for (const entry of cases) {
      const resolution = await resolveInviteToken('legacy-token', {
        classifyCode: async () => {
          throw new Error('classify should not run');
        },
        getInvitationByToken: async () => ({ invitationToken: 'NM-7X4K92', ...entry.row }),
        now,
      });
      assert.equal(invitationStatusReason(entry.row, now), entry.reason);
      assert.deepEqual(inviteTokenFieldState(resolution), {
        code: '',
        errorKind: 'invitation',
        errorReason: entry.reason,
      });
    }

    const missing = await resolveInviteToken('missing-token', {
      classifyCode: async () => {
        throw new Error('classify should not run');
      },
      getInvitationByToken: async () => null,
    });
    assert.deepEqual(inviteTokenFieldState(missing), {
      code: '',
      errorKind: 'invitation',
      errorReason: 'not_found',
    });
  });
});

describe('pending invite link token', () => {
  it('survives beside the auto-redeem code and is not that code', () => {
    usePendingInviteStore.getState().clear();
    usePendingInviteStore.getState().clearIncomingToken();
    usePendingInviteStore.getState().setIncomingToken('legacy-token');
    assert.equal(usePendingInviteStore.getState().code, null);
    assert.equal(usePendingInviteStore.getState().incomingToken, 'legacy-token');

    usePendingInviteStore.getState().setCode('NM-TYPED');
    assert.equal(usePendingInviteStore.getState().incomingToken, 'legacy-token');
    usePendingInviteStore.getState().clear();
    assert.equal(usePendingInviteStore.getState().code, null);
    assert.equal(usePendingInviteStore.getState().incomingToken, 'legacy-token');
    usePendingInviteStore.getState().clearIncomingToken();
    assert.equal(usePendingInviteStore.getState().incomingToken, null);

    const auth = fs.readFileSync(path.join(process.cwd(), 'src/store/authStore.ts'), 'utf8');
    const fn = auth.slice(
      auth.indexOf('async function redeemPendingCodeIfAny'),
      auth.indexOf('interface AuthState')
    );
    assert.match(fn, /usePendingInviteStore\.getState\(\)\.code/);
    assert.doesNotMatch(fn, /incomingToken/);
  });

  it('returns to Enter Invitation Code after auth and holds the paywall until then', () => {
    assert.equal(
      routeAfterAuthenticatedInvite({
        isAuthenticated: false,
        incomingToken: 'legacy-token',
        currentRoute: ScreenNames.SIGN_UP,
      }),
      'leave'
    );
    assert.equal(
      routeAfterAuthenticatedInvite({
        isAuthenticated: true,
        incomingToken: null,
        currentRoute: ScreenNames.HOME_TABS,
      }),
      'leave'
    );
    assert.equal(
      routeAfterAuthenticatedInvite({
        isAuthenticated: true,
        incomingToken: 'legacy-token',
        currentRoute: ScreenNames.PERMISSION,
      }),
      'redeem'
    );
    assert.equal(
      routeAfterAuthenticatedInvite({
        isAuthenticated: true,
        incomingToken: 'legacy-token',
        currentRoute: ScreenNames.REDEEM_INVITE_CODE,
      }),
      'leave'
    );
    assert.equal(shouldHoldPaywallForInviteConfirm(ScreenNames.REDEEM_INVITE_CODE, 'legacy-token'), true);
    assert.equal(shouldHoldPaywallForInviteConfirm(ScreenNames.REDEEM_INVITE_CODE, null), false);
    assert.equal(shouldHoldPaywallForInviteConfirm(ScreenNames.HOME_TABS, 'legacy-token'), false);
  });
});

describe('resolveInviteTokenWithRetry', () => {
  it('retries a thrown check with the short backoff and then prefills', async () => {
    const delays: number[] = [];
    let calls = 0;
    const outcome = await resolveInviteTokenWithRetry('nm-7x4k92', {
      classifyCode: async () => {
        calls += 1;
        if (calls < INVITE_CHECK_MAX_ATTEMPTS) {
          throw new Error('network');
        }
        return { ok: true, kind: 'invitation', code: 'NM-7X4K92' };
      },
      getInvitationByToken: async () => {
        throw new Error('lookup should not run for a code token');
      },
      delay: async (ms) => {
        delays.push(ms);
      },
    });
    assert.equal(calls, 3);
    assert.deepEqual(delays, [...INVITE_CHECK_RETRY_DELAYS_MS]);
    assert.deepEqual(outcome, {
      status: 'resolved',
      resolution: { status: 'prefill', code: 'NM-7X4K92' },
    });
  });

  it('stops after the last thrown attempt and does not treat that as an answer', async () => {
    const delays: number[] = [];
    let calls = 0;
    const outcome = await resolveInviteTokenWithRetry('legacy-token', {
      classifyCode: async () => {
        throw new Error('classify should not run');
      },
      getInvitationByToken: async () => {
        calls += 1;
        throw new Error('offline');
      },
      delay: async (ms) => {
        delays.push(ms);
      },
    });
    assert.equal(calls, INVITE_CHECK_MAX_ATTEMPTS);
    assert.deepEqual(delays, [...INVITE_CHECK_RETRY_DELAYS_MS]);
    assert.equal(outcome.status, 'thrown');
    if (outcome.status === 'thrown') {
      assert.equal(outcome.attempts, INVITE_CHECK_MAX_ATTEMPTS);
      assert.equal(outcome.error instanceof Error && outcome.error.message, 'offline');
    }
  });

  it('does not retry not_found, expired, accepted, or revoked', async () => {
    for (const reason of ['not_found', 'expired', 'accepted', 'revoked'] as const) {
      const delays: number[] = [];
      let calls = 0;
      const outcome = await resolveInviteTokenWithRetry('NM-7X4K92', {
        classifyCode: async () => {
          calls += 1;
          return { ok: false, kind: 'invitation', reason };
        },
        getInvitationByToken: async () => {
          throw new Error('lookup should not run');
        },
        delay: async (ms) => {
          delays.push(ms);
        },
      });
      assert.equal(calls, 1, reason);
      assert.deepEqual(delays, [], reason);
      assert.equal(outcome.status, 'resolved');
      if (outcome.status === 'resolved') {
        assert.deepEqual(presentInviteCheck('NM-7X4K92', outcome), {
          code: '',
          errorKind: 'invitation',
          errorReason: reason,
          incomingToken: null,
          checkFailed: false,
        });
      }
    }
  });

  it('aborts before the next wait when the screen has moved on', async () => {
    let calls = 0;
    const delays: number[] = [];
    const outcome = await resolveInviteTokenWithRetry('NM-7X4K92', {
      classifyCode: async () => {
        calls += 1;
        throw new Error('network');
      },
      getInvitationByToken: async () => null,
      delay: async (ms) => {
        delays.push(ms);
      },
      shouldAbort: () => calls >= 1,
    });
    assert.equal(calls, 1);
    assert.deepEqual(delays, []);
    assert.deepEqual(outcome, { status: 'aborted', attempts: 1 });
  });
});

describe('keep token when the check throws', () => {
  it('keeps an NM-shaped token uppercased and a raw token as-is', async () => {
    const thrown = { status: 'thrown' as const, attempts: 3, error: new Error('network') };
    assert.deepEqual(presentInviteCheck('  nm-7x4k92  ', thrown), {
      code: 'NM-7X4K92',
      errorKind: null,
      errorReason: null,
      incomingToken: 'nm-7x4k92',
      checkFailed: true,
    });
    assert.deepEqual(presentInviteCheck(' legacy-token ', thrown), {
      code: 'legacy-token',
      errorKind: null,
      errorReason: null,
      incomingToken: 'legacy-token',
      checkFailed: true,
    });
    assert.equal(continueShouldRecheck(true, 'nm-7x4k92', 'NM-7X4K92'), true);
    assert.equal(continueShouldRecheck(true, 'nm-7x4k92', ''), true);
    assert.equal(continueShouldRecheck(true, 'legacy-token', 'legacy-token'), true);
    assert.equal(continueShouldRecheck(true, 'legacy-token', 'NM-OTHER'), false);
    assert.equal(continueShouldRecheck(true, '   ', 'NM-7X4K92'), false);
    assert.equal(continueShouldRecheck(false, 'nm-7x4k92', 'NM-7X4K92'), false);
  });

  it('still clears the field when the check resolves to a real answer', () => {
    const presentation = presentInviteCheck('legacy-token', {
      status: 'resolved',
      resolution: { status: 'error', kind: 'invitation', reason: 'accepted' },
    });
    assert.deepEqual(presentation, {
      code: '',
      errorKind: 'invitation',
      errorReason: 'accepted',
      incomingToken: null,
      checkFailed: false,
    });
    assert.equal(continueShouldRecheck(presentation.checkFailed, presentation.incomingToken), false);
  });
});

describe('re-run an unresolved invite check', () => {
  it('runs again when the app becomes active with a token that threw', () => {
    assert.equal(shouldRerunInviteCheck({
      appState: 'active',
      checkFailed: true,
      token: 'NM-7X4K92',
      isFocused: true,
    }), true);
    assert.equal(shouldRerunInviteCheck({
      appState: 'background',
      checkFailed: true,
      token: 'NM-7X4K92',
    }), false);
    assert.equal(shouldRerunInviteCheck({
      appState: 'active',
      checkFailed: false,
      token: 'NM-7X4K92',
    }), false);
    assert.equal(shouldRerunInviteCheck({
      appState: 'active',
      checkFailed: true,
      token: '  ',
    }), false);
    assert.equal(shouldRerunInviteCheck({
      appState: 'active',
      checkFailed: true,
      token: 'NM-7X4K92',
      isFocused: false,
    }), false);
  });

  it('changes the effect key when the same token arrives with a new attempt', () => {
    const first = withInviteLinkAttempt('NM-7X4K92', 1_700_000_000_000);
    const second = withInviteLinkAttempt('NM-7X4K92', 1_700_000_000_000);
    assert.equal(first.token, 'NM-7X4K92');
    assert.notEqual(first.attempt, second.attempt);
    assert.equal(
      inviteCheckEffectKey(first.token, first.attempt) === inviteCheckEffectKey(second.token, second.attempt),
      false
    );
    assert.equal(inviteCheckEffectKey('NM-7X4K92', first.attempt), inviteCheckEffectKey('NM-7X4K92', first.attempt));
    assert.notEqual(inviteCheckEffectKey('NM-7X4K92', undefined), inviteCheckEffectKey('NM-7X4K92', first.attempt));

    const screen = fs.readFileSync(
      path.join(process.cwd(), 'src/navigation/screens/RedeemInviteCode.tsx'),
      'utf8'
    );
    assert.match(screen, /continueShouldRecheck/);
    assert.match(screen, /attemptParam/);
    assert.match(screen, /presentInviteCheck/);
  });
});
