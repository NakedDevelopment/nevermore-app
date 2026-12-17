import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createUserScopedPersist, scopedPersistKey } from './userScopedPersist';
import { createPurposeBinding, PURPOSE_STORAGE_KEY } from './userPurposeBinding';
import { usePendingInviteStore } from './pendingInvite.store';

type Memory = {
  map: Map<string, string>;
  storage: {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
    removeItem: (key: string) => Promise<void>;
  };
};

function memoryStorage(): Memory {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: async (key) => (map.has(key) ? map.get(key)! : null),
      setItem: async (key, value) => {
        map.set(key, value);
      },
      removeItem: async (key) => {
        map.delete(key);
      },
    },
  };
}

function envelope(state: Record<string, unknown>): string {
  return JSON.stringify({ state, version: 0 });
}

function readEnvelope(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  const parsed = JSON.parse(raw) as { state?: Record<string, unknown> };
  return parsed.state ?? null;
}

type JsonBinding = {
  bind: (userId: string | null) => Promise<void>;
  read: () => Record<string, unknown>;
  write: (state: Record<string, unknown>) => Promise<void>;
};

function jsonBinding(mem: Memory, legacyKey: string, defaults: Record<string, unknown>): JsonBinding {
  const persist = createUserScopedPersist({ legacyKey, storage: mem.storage });
  let memory = { ...defaults };
  return {
    bind: (userId) =>
      persist.bind(userId, {
        resetLocal: () => {
          memory = { ...defaults };
        },
        rehydrate: async () => {
          const raw = await persist.storage.getItem(legacyKey);
          if (!raw) return;
          const state = readEnvelope(raw);
          if (state) memory = { ...defaults, ...state };
        },
      }),
    read: () => memory,
    write: async (state) => {
      memory = { ...defaults, ...state };
      await persist.storage.setItem(legacyKey, envelope(memory));
    },
  };
}

describe('signed-in local data follows the user', () => {
  it('runs A, sign-out, B, sign-out, A across purpose, trial, onboarding, and push', async () => {
    const mem = memoryStorage();
    const purpose = createPurposeBinding(mem.storage);
    const trial = jsonBinding(mem, 'trial-storage', { trialStartDate: null });
    const onboarding = jsonBinding(mem, 'onboarding-storage', {
      isOnboardingComplete: false,
      currentOnboardingStep: null,
    });
    const push = jsonBinding(mem, 'push-notification-storage', {
      notificationsEnabled: false,
      optedInAt: null,
      nextMessageDay: 1,
    });

    const bindAll = async (userId: string | null) => {
      await purpose.bind(userId);
      await trial.bind(userId);
      await onboarding.bind(userId);
      await push.bind(userId);
    };

    await bindAll('user-a');
    await purpose.save('seek-help');
    await trial.write({ trialStartDate: '2026-01-01T00:00:00.000Z' });
    await onboarding.write({
      isOnboardingComplete: true,
      currentOnboardingStep: null,
    });
    await push.write({
      notificationsEnabled: true,
      optedInAt: '2026-01-02T00:00:00.000Z',
      nextMessageDay: 3,
    });

    await bindAll(null);
    assert.equal(await purpose.read(), null);
    assert.equal(trial.read().trialStartDate, null);
    assert.equal(onboarding.read().isOnboardingComplete, false);
    assert.equal(push.read().notificationsEnabled, false);
    await trial.write({ trialStartDate: 'stolen' });
    assert.equal(
      readEnvelope(mem.map.get(scopedPersistKey('trial-storage', 'user-a')))?.trialStartDate,
      '2026-01-01T00:00:00.000Z',
    );

    await bindAll('user-b');
    assert.equal(await purpose.read(), null);
    assert.equal(trial.read().trialStartDate, null);
    assert.equal(onboarding.read().isOnboardingComplete, false);
    assert.equal(onboarding.read().currentOnboardingStep, null);
    assert.equal(push.read().notificationsEnabled, false);
    await purpose.save('help-someone');
    await trial.write({ trialStartDate: '2026-02-01T00:00:00.000Z' });
    await onboarding.write({
      isOnboardingComplete: false,
      currentOnboardingStep: 'Permission',
    });
    await push.write({
      notificationsEnabled: false,
      optedInAt: null,
      nextMessageDay: 1,
    });

    await bindAll(null);
    await bindAll('user-a');
    assert.equal(await purpose.read(), 'seek-help');
    assert.equal(trial.read().trialStartDate, '2026-01-01T00:00:00.000Z');
    assert.equal(onboarding.read().isOnboardingComplete, true);
    assert.equal(push.read().notificationsEnabled, true);
    assert.equal(push.read().nextMessageDay, 3);
    assert.equal(await purpose.bind('user-b').then(() => purpose.read()), 'help-someone');
    assert.notEqual(
      mem.map.get(scopedPersistKey(PURPOSE_STORAGE_KEY, 'user-b')),
      mem.map.get(scopedPersistKey(PURPOSE_STORAGE_KEY, 'user-a')),
    );
  });

  it('gives an unscoped legacy blob to the first signed-in user only', async () => {
    const mem = memoryStorage();
    mem.map.set(PURPOSE_STORAGE_KEY, 'help-someone');
    mem.map.set('trial-storage', envelope({ trialStartDate: '2024-05-01T00:00:00.000Z' }));
    mem.map.set(
      'onboarding-storage',
      envelope({ isOnboardingComplete: true, currentOnboardingStep: null }),
    );

    const purpose = createPurposeBinding(mem.storage);
    const trial = jsonBinding(mem, 'trial-storage', { trialStartDate: null });
    const onboarding = jsonBinding(mem, 'onboarding-storage', {
      isOnboardingComplete: false,
      currentOnboardingStep: null,
    });

    await purpose.bind(null);
    assert.equal(mem.map.get(PURPOSE_STORAGE_KEY), 'help-someone');

    await purpose.bind('user-a');
    await trial.bind('user-a');
    await onboarding.bind('user-a');
    assert.equal(await purpose.read(), 'help-someone');
    assert.equal(trial.read().trialStartDate, '2024-05-01T00:00:00.000Z');
    assert.equal(onboarding.read().isOnboardingComplete, true);
    assert.equal(mem.map.has(PURPOSE_STORAGE_KEY), false);
    assert.equal(mem.map.has('trial-storage'), false);

    await purpose.bind(null);
    await trial.bind(null);
    await onboarding.bind(null);
    await purpose.bind('user-b');
    await trial.bind('user-b');
    await onboarding.bind('user-b');
    assert.equal(await purpose.read(), null);
    assert.equal(trial.read().trialStartDate, null);
    assert.equal(onboarding.read().isOnboardingComplete, false);
  });
});

describe('acceptance wiring', () => {
  const root = path.join(__dirname, '..');
  const auth = fs.readFileSync(path.join(__dirname, 'authStore.ts'), 'utf8');
  const audio = fs.readFileSync(path.join(root, 'services/audioCache.service.ts'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
  const nickname = fs.readFileSync(path.join(root, 'hooks/useNickname.tsx'), 'utf8');
  const purposeHook = fs.readFileSync(path.join(root, 'hooks/usePurpose.tsx'), 'utf8');
  const redeem = fs.readFileSync(path.join(root, 'navigation/screens/RedeemInviteCode.tsx'), 'utf8');
  const subscription = fs.readFileSync(path.join(__dirname, 'subscriptionStore.ts'), 'utf8');

  it('scopes the personal stores and leaves the audio cache on the device', () => {
    for (const file of ['onboardingStore.ts', 'trialStore.ts', 'pushNotificationStore.ts']) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
      assert.match(source, /createUserScopedPersist/);
      assert.match(source, /skipHydration: true/);
    }
    assert.match(audio, /const CACHE_INDEX_KEY = '@audio_cache_index_v3'/);
    assert.doesNotMatch(audio, /userScopedPersist/);
    assert.doesNotMatch(auth, /audio_cache|audioCache/);
    assert.match(subscription, /partialize: \(\) => \(\{\}\)/);
    assert.match(subscription, /delete stored\.isSubscribed/);
  });

  it('links push to the signed-in user and unlinks it on sign-out without asking for OS permission again', () => {
    const signOutStart = auth.indexOf('signOut: async');
    const signOutEnd = auth.indexOf('deleteAccount: async');
    const signOut = auth.slice(signOutStart, signOutEnd);
    const bindAt = signOut.indexOf('bindLocalDataToUser(null)');
    const resetAt = signOut.indexOf('resetPushNotificationState()');
    assert.ok(bindAt >= 0 && resetAt > bindAt);
    assert.match(signOut, /unlinkPushIdentity\(\)/);
    assert.match(signOut, /iapService\.logOut\(\)/);
    assert.doesNotMatch(signOut, /requestPermission|requestPermissionsAsync/);
    assert.match(auth, /identifyOneSignalUser\(userId, email\)/);
    for (const method of ['signUp: async', 'signIn: async', 'createMagicURLSession: async']) {
      const start = auth.indexOf(method);
      const bind = auth.indexOf('linkPushIdentity(user.$id, user.email)', start);
      assert.ok(bind > start, method);
    }
    const check = auth.slice(
      auth.indexOf('checkAuth: async'),
      auth.indexOf('sendPasswordRecovery: async'),
    );
    assert.match(check, /linkPushIdentity\(user\.\$id, user\.email\)/);
    assert.match(check, /unlinkPushIdentity\(\)/);
    assert.match(check, /iapService\.logOut\(\)/);
    const updater = app.slice(app.indexOf('setSubscriptionUpdater'), app.indexOf('iapService.init'));
    assert.match(updater, /isAuthenticated/);
    assert.match(updater, /setSubscribed\(value\)/);
  });

  it('logs a hand-typed invitation once and does not treat an access code as one', () => {
    assert.match(redeem, /setCode\(result\.code, result\.kind\)/);
    const signUpStart = auth.indexOf('signUp: async');
    const signUpEnd = auth.indexOf('signIn: async');
    const signUp = auth.slice(signUpStart, signUpEnd);
    assert.ok(signUp.indexOf('typedInvitationPending') < signUp.indexOf('redeemPendingCodeIfAny'));
    assert.match(signUp, /hasTypedInvitation\(\)/);
    assert.match(auth, /codeKind === 'invitation'/);
    const reports = signUp.match(/reportRegistration\(/g) ?? [];
    assert.equal(reports.length, 1);
    assert.match(nickname, /readPurpose\(/);
    assert.doesNotMatch(nickname, /removeItem/);
    assert.match(purposeHook, /readPurpose\(/);
    assert.doesNotMatch(purposeHook, /AsyncStorage/);
  });

  it('starts a new sign-up without the previous account onboarding or purpose', () => {
    const signUpStart = auth.indexOf('signUp: async');
    const signUpEnd = auth.indexOf('signIn: async');
    const signUp = auth.slice(signUpStart, signUpEnd);
    const bindAt = signUp.indexOf('bindLocalDataToUser(user.$id)');
    assert.ok(bindAt > 0);
    assert.ok(signUp.indexOf('clearPurposeValue()') > bindAt);
    assert.ok(signUp.indexOf('resetTrial()') > bindAt);
    assert.ok(signUp.indexOf('resetOnboarding()') > bindAt);
    assert.ok(signUp.indexOf('setCurrentStep(ScreenNames.PERMISSION)') > signUp.indexOf('resetOnboarding()'));
    assert.doesNotMatch(signUp, /completeOnboarding\(\)/);
    const signIn = auth.slice(auth.indexOf('signIn: async'), auth.indexOf('signOut: async'));
    assert.ok(signIn.indexOf('completeOnboarding()') > signIn.indexOf('bindLocalDataToUser(user.$id)'));
  });
});

describe('pending invitation kind', () => {
  it('remembers a typed invitation and clears it with the code', () => {
    usePendingInviteStore.getState().clear();
    usePendingInviteStore.getState().setIncomingToken('keep-link');
    usePendingInviteStore.getState().setCode('NM-7X4K92', 'invitation');
    assert.equal(usePendingInviteStore.getState().codeKind, 'invitation');
    usePendingInviteStore.getState().setCode('PILOT', 'access_code');
    assert.equal(usePendingInviteStore.getState().codeKind, 'access_code');
    usePendingInviteStore.getState().clear();
    assert.equal(usePendingInviteStore.getState().code, null);
    assert.equal(usePendingInviteStore.getState().codeKind, null);
    assert.equal(usePendingInviteStore.getState().incomingToken, 'keep-link');
    usePendingInviteStore.getState().clearIncomingToken();
  });
});
