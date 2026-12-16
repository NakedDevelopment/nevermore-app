export type SyncedBookmark = {
  id: string;
  title: string;
  timestamp: number;
  role: string;
};

export type SyncedUserData = {
  bookmarks?: SyncedBookmark[];
  bookmarkActiveTab?: 'Recovery' | 'Support';
  fortyDayCompletedTasks?: Record<string, boolean>;
  fortyDayCurrentDay?: number;
  updatedAt?: string;
};

export const USER_DATA_PREF_KEY = 'nevermoreUserData';

export function parseSyncedData(value: unknown): SyncedUserData {
  if (!value) {
    return {};
  }

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === 'object' && parsed !== null ? parsed : {};
    } catch {
      return {};
    }
  }

  return typeof value === 'object' && value !== null ? (value as SyncedUserData) : {};
}

export function mergeSyncedUserData(
  current: SyncedUserData,
  patch: Partial<SyncedUserData>,
  updatedAt: string,
): SyncedUserData {
  return {
    ...current,
    ...patch,
    updatedAt,
  };
}

/** Runs each task only after the previous one settles, including failures. */
export function createAsyncMutex() {
  let tail: Promise<void> = Promise.resolve();
  return function runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task);
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

type Prefs = Record<string, unknown>;

export function createUserDataSync(deps: {
  getPrefs: () => Promise<Prefs>;
  updatePrefs: (prefs: Prefs) => Promise<void>;
  now?: () => string;
}) {
  const runExclusive = createAsyncMutex();
  const now = deps.now ?? (() => new Date().toISOString());

  return {
    async getSyncedUserData(): Promise<SyncedUserData> {
      const prefs = await deps.getPrefs();
      return parseSyncedData(prefs[USER_DATA_PREF_KEY]);
    },

    async updateSyncedUserData(patch: Partial<SyncedUserData>): Promise<void> {
      await runExclusive(async () => {
        const prefs = await deps.getPrefs();
        const current = parseSyncedData(prefs[USER_DATA_PREF_KEY]);
        await deps.updatePrefs({
          ...prefs,
          [USER_DATA_PREF_KEY]: mergeSyncedUserData(current, patch, now()),
        });
      });
    },
  };
}
