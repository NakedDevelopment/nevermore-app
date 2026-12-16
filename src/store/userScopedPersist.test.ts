import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createUserScopedPersist,
  legacyOwnerStorageKey,
  planScopeForUser,
  resolveBookmarks,
  resolveFortyDayProgress,
  scopedPersistKey,
} from './userScopedPersist';

const LEGACY = 'forty-day-storage';

function envelope(currentDay: number, completedTasks: Record<string, boolean>): string {
  return JSON.stringify({
    state: { currentDay, completedTasks },
    version: 0,
  });
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: async (key: string) => (map.has(key) ? map.get(key)! : null),
      setItem: async (key: string, value: string) => {
        map.set(key, value);
      },
      removeItem: async (key: string) => {
        map.delete(key);
      },
    },
  };
}

describe('planScopeForUser', () => {
  it('copies an unclaimed legacy blob to the signed-in user once', () => {
    const legacy = envelope(4, { 'day-1-task-1': true });
    const plan = planScopeForUser(LEGACY, 'user-a', {
      legacy,
      owner: null,
      scoped: null,
    });

    assert.equal(plan.migratedLegacy, true);
    assert.equal(plan.hydrateRaw, legacy);
    assert.deepEqual(plan.writes, [
      { key: scopedPersistKey(LEGACY, 'user-a'), value: legacy },
      { key: legacyOwnerStorageKey(LEGACY), value: 'user-a' },
    ]);
    assert.deepEqual(plan.deletes, [LEGACY]);
  });

  it('does not give the legacy blob to a second user', () => {
    const legacy = envelope(4, { 'day-1-task-1': true });
    const plan = planScopeForUser(LEGACY, 'user-b', {
      legacy,
      owner: 'user-a',
      scoped: null,
    });

    assert.equal(plan.migratedLegacy, false);
    assert.equal(plan.hydrateRaw, null);
    assert.deepEqual(plan.writes, []);
    assert.deepEqual(plan.deletes, []);
  });

  it('does not migrate again once an owner marker exists', () => {
    const legacy = envelope(6, { 'day-2-task-9': true });
    const first = planScopeForUser(LEGACY, 'user-a', {
      legacy,
      owner: null,
      scoped: null,
    });
    assert.equal(first.migratedLegacy, true);

    const second = planScopeForUser(LEGACY, 'user-b', {
      legacy,
      owner: 'user-a',
      scoped: null,
    });
    assert.equal(second.migratedLegacy, false);
    assert.equal(second.hydrateRaw, null);
    assert.deepEqual(second.writes, []);
    assert.deepEqual(second.deletes, []);
  });
});

describe('user scoped persist controller', () => {
  async function bindHarness() {
    const mem = memoryStorage();
    const persist = createUserScopedPersist({
      legacyKey: LEGACY,
      storage: mem.storage,
    });
    let loaded: string | null = null;

    const bind = async (userId: string | null) => {
      await persist.bind(userId, {
        resetLocal: () => {
          loaded = null;
          void persist.storage.setItem(LEGACY, envelope(1, {}));
        },
        rehydrate: async () => {
          loaded = await persist.storage.getItem(LEGACY);
          if (!loaded) {
            await persist.storage.setItem(LEGACY, envelope(1, {}));
            loaded = envelope(1, {});
          }
        },
      });
    };

    return { mem, persist, bind, loaded: () => loaded };
  }

  it('switches A to a fresh B and restores A on return', async () => {
    const { mem, persist, bind, loaded } = await bindHarness();
    const progressA = envelope(5, { 'day-3-task-2': true });
    const progressB = envelope(2, { 'day-1-task-4': true });

    await bind('user-a');
    await persist.storage.setItem(LEGACY, progressA);
    await bind(null);
    assert.equal(mem.map.get(scopedPersistKey(LEGACY, 'user-a')), progressA);
    assert.equal(loaded(), null);

    await bind('user-b');
    assert.equal(loaded(), envelope(1, {}));
    await persist.storage.setItem(LEGACY, progressB);
    await bind(null);

    await bind('user-a');
    assert.equal(loaded(), progressA);
    assert.equal(mem.map.get(scopedPersistKey(LEGACY, 'user-b')), progressB);
    assert.equal(mem.map.get(scopedPersistKey(LEGACY, 'user-a')), progressA);
  });

  it('migrates the legacy key to the first signed-in user and only them', async () => {
    const { mem, bind, loaded } = await bindHarness();
    const legacy = envelope(9, { 'day-8-task-1': true });
    mem.map.set(LEGACY, legacy);

    await bind(null);
    assert.equal(mem.map.get(LEGACY), legacy);
    assert.equal(mem.map.has(legacyOwnerStorageKey(LEGACY)), false);

    await bind('user-a');
    assert.equal(loaded(), legacy);
    assert.equal(mem.map.has(LEGACY), false);
    assert.equal(mem.map.get(legacyOwnerStorageKey(LEGACY)), 'user-a');
    assert.equal(mem.map.get(scopedPersistKey(LEGACY, 'user-a')), legacy);

    mem.map.set(LEGACY, envelope(1, { 'day-1-task-stolen': true }));
    await bind(null);
    await bind('user-b');
    assert.equal(loaded(), envelope(1, {}));
    assert.equal(mem.map.get(scopedPersistKey(LEGACY, 'user-a')), legacy);
    assert.equal(mem.map.has(scopedPersistKey(LEGACY, 'user-b')), true);
    assert.notEqual(
      mem.map.get(scopedPersistKey(LEGACY, 'user-b')),
      envelope(1, { 'day-1-task-stolen': true }),
    );
  });

  it('drops a deleted account blob without touching the other account', async () => {
    const { mem, persist, bind } = await bindHarness();
    await bind('user-a');
    await persist.storage.setItem(LEGACY, envelope(3, { 'day-1-task-1': true }));
    await bind(null);
    await bind('user-b');
    await persist.storage.setItem(LEGACY, envelope(2, { 'day-2-task-2': true }));

    await persist.forget('user-a');
    assert.equal(mem.map.has(scopedPersistKey(LEGACY, 'user-a')), false);
    assert.equal(
      mem.map.get(scopedPersistKey(LEGACY, 'user-b')),
      envelope(2, { 'day-2-task-2': true }),
    );
  });
});

describe('resolveFortyDayProgress', () => {
  const local = {
    currentDay: 4,
    completedTasks: { 'day-1-task-1': true },
  };

  it('keeps local progress when the server has nothing stored', () => {
    assert.deepEqual(
      resolveFortyDayProgress(local, { currentDay: 1, completedTasks: {} }),
      local,
    );
    assert.deepEqual(resolveFortyDayProgress(local, {}), local);
  });

  it('uses server progress when the account has some', () => {
    const resolved = resolveFortyDayProgress(
      { currentDay: 1, completedTasks: {} },
      { currentDay: 6, completedTasks: { 'day-5-task-1': true } },
    );
    assert.equal(resolved.currentDay, 6);
    assert.deepEqual(resolved.completedTasks, { 'day-5-task-1': true });
  });

  it('lets a non-empty server replace a different local snapshot', () => {
    const resolved = resolveFortyDayProgress(local, {
      currentDay: 2,
      completedTasks: { 'day-2-task-8': true },
    });
    assert.equal(resolved.currentDay, 2);
    assert.deepEqual(resolved.completedTasks, { 'day-2-task-8': true });
  });
});

describe('auth wiring', () => {
  const auth = fs.readFileSync(path.join(__dirname, 'authStore.ts'), 'utf8');
  const helperStart = auth.indexOf('async function bindLocalDataToUser');
  const helperEnd = auth.indexOf('async function forgetLocalData');
  const helper = auth.slice(helperStart, helperEnd);

  it('rebinds 40-day progress and bookmarks on every signed-in session', () => {
    assert.match(helper, /bindFortyDayProgressToUser\(userId\)/);
    assert.match(helper, /bindBookmarksToUser\(userId\)/);
    const sessions = ['signUp: async', 'signIn: async', 'checkAuth: async', 'createMagicURLSession: async'];
    for (const method of sessions) {
      const start = auth.indexOf(method);
      assert.ok(start >= 0, method);
      const next = auth.indexOf('hydrateProgressFromBackend', start);
      const bind = auth.indexOf('bindLocalDataToUser(user.$id)', start);
      assert.ok(bind > start && bind < next, method);
    }
  });

  it('sign-out hides local progress without clearing the saved blob', () => {
    const start = auth.indexOf('signOut: async');
    const end = auth.indexOf('deleteAccount: async');
    const signOut = auth.slice(start, end);
    assert.match(signOut, /bindLocalDataToUser\(null\)/);
    assert.match(helper, /bindFortyDayProgressToUser\(userId\)/);
    assert.match(helper, /bindBookmarksToUser\(userId\)/);
    assert.doesNotMatch(signOut, /clearProgress\(/);
    assert.doesNotMatch(signOut, /clearBookmarks\(/);
  });
});

describe('resolveBookmarks', () => {
  it('keeps local bookmarks when the server list is missing or empty', () => {
    const local = [{ id: '1' }];
    assert.deepEqual(resolveBookmarks(local, undefined), local);
    assert.deepEqual(resolveBookmarks(local, []), local);
  });

  it('uses a non-empty server list', () => {
    const server = [{ id: 'server' }];
    assert.deepEqual(resolveBookmarks([{ id: 'local' }], server), server);
  });
});
