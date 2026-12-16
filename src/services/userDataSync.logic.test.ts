import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createUserDataSync } from './userDataSync.logic';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('userDataSync back-to-back writes', () => {
  it('keeps both patches when two updates read before either write finishes', async () => {
    let prefs: Record<string, unknown> = {
      nevermoreUserData: { bookmarks: [{ id: 'keep', title: 'A', timestamp: 1, role: 'Recovery' }] },
    };
    const log: string[] = [];
    const sync = createUserDataSync({
      getPrefs: async () => {
        log.push('read');
        const snapshot = structuredClone(prefs);
        await delay(20);
        return snapshot;
      },
      updatePrefs: async (next) => {
        log.push('write');
        await delay(20);
        prefs = next;
      },
      now: () => '2026-01-01T00:00:00.000Z',
    });

    await Promise.all([
      sync.updateSyncedUserData({ fortyDayCurrentDay: 4 }),
      sync.updateSyncedUserData({ bookmarkActiveTab: 'Support' }),
    ]);

    const saved = prefs.nevermoreUserData as {
      bookmarks: { id: string }[];
      fortyDayCurrentDay: number;
      bookmarkActiveTab: string;
    };
    assert.equal(saved.fortyDayCurrentDay, 4);
    assert.equal(saved.bookmarkActiveTab, 'Support');
    assert.equal(saved.bookmarks[0].id, 'keep');
    assert.deepEqual(log, ['read', 'write', 'read', 'write']);
  });

  it('still applies the next update after a write fails', async () => {
    let prefs: Record<string, unknown> = { nevermoreUserData: {} };
    let writes = 0;
    const sync = createUserDataSync({
      getPrefs: async () => structuredClone(prefs),
      updatePrefs: async (next) => {
        writes += 1;
        if (writes === 1) throw new Error('prefs busy');
        prefs = next;
      },
    });

    await assert.rejects(sync.updateSyncedUserData({ fortyDayCurrentDay: 2 }));
    await sync.updateSyncedUserData({ fortyDayCurrentDay: 3 });
    assert.equal(
      (prefs.nevermoreUserData as { fortyDayCurrentDay: number }).fortyDayCurrentDay,
      3,
    );
  });
});
