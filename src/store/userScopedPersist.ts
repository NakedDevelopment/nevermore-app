/**
 * Per-user AsyncStorage scope for zustand persist blobs.
 *
 * The unscoped key (for example `forty-day-storage`) is shared by every
 * account on the device. This module keeps each account's blob under
 * `${legacyKey}:${userId}` and, once, gives the old unscoped blob to the
 * first signed-in user. Signing out does not write, so that user's blob
 * stays put until they sign in again.
 */

export function scopedPersistKey(legacyKey: string, userId: string): string {
  return `${legacyKey}:${userId}`;
}

export function legacyOwnerStorageKey(legacyKey: string): string {
  return `${legacyKey}:legacy-owner`;
}

export type ScopeSnapshot = {
  legacy: string | null;
  owner: string | null;
  scoped: string | null;
};

export type ScopePlan = {
  writes: { key: string; value: string }[];
  deletes: string[];
  /** Blob to load for this user, or null when they have none yet. */
  hydrateRaw: string | null;
  /** True only when this call copied the unscoped blob onto this user. */
  migratedLegacy: boolean;
};

const hasText = (value: string | null | undefined): value is string =>
  typeof value === 'string' && value.length > 0;

export function planScopeForUser(
  legacyKey: string,
  userId: string,
  snapshot: ScopeSnapshot,
): ScopePlan {
  const userKey = scopedPersistKey(legacyKey, userId);
  const ownerKey = legacyOwnerStorageKey(legacyKey);
  const writes: ScopePlan['writes'] = [];
  const deletes: string[] = [];
  let hydrateRaw = hasText(snapshot.scoped) ? snapshot.scoped : null;
  let migratedLegacy = false;

  if (hasText(snapshot.legacy) && !hasText(snapshot.owner)) {
    if (!hydrateRaw) {
      writes.push({ key: userKey, value: snapshot.legacy });
      hydrateRaw = snapshot.legacy;
      migratedLegacy = true;
    }
    writes.push({ key: ownerKey, value: userId });
    deletes.push(legacyKey);
  }

  return { writes, deletes, hydrateRaw, migratedLegacy };
}

export type FortyDayProgress = {
  currentDay: number;
  completedTasks: Record<string, boolean>;
};

export function serverHasStoredFortyDayProgress(server: {
  currentDay?: unknown;
  completedTasks?: unknown;
}): boolean {
  const tasks = server.completedTasks;
  if (tasks && typeof tasks === 'object' && !Array.isArray(tasks)) {
    if (Object.keys(tasks).length > 0) return true;
  }
  return (
    typeof server.currentDay === 'number' &&
    Number.isFinite(server.currentDay) &&
    server.currentDay > 1
  );
}

/**
 * Server progress wins when the account has some stored there.
 * An empty server payload leaves local progress alone so a legacy migration
 * (or a sign-out that never reached the server) is not wiped on the next sign-in.
 */
export function resolveFortyDayProgress(
  local: FortyDayProgress,
  server: { currentDay?: unknown; completedTasks?: unknown },
): FortyDayProgress {
  if (!serverHasStoredFortyDayProgress(server)) {
    return local;
  }

  const tasks = server.completedTasks;
  const completedTasks =
    tasks && typeof tasks === 'object' && !Array.isArray(tasks)
      ? { ...(tasks as Record<string, boolean>) }
      : local.completedTasks;

  const currentDay =
    typeof server.currentDay === 'number' &&
    Number.isFinite(server.currentDay) &&
    server.currentDay >= 1
      ? server.currentDay
      : local.currentDay;

  return { currentDay, completedTasks };
}

export function resolveBookmarks<T>(local: T[], server: unknown): T[] {
  if (Array.isArray(server) && server.length > 0) {
    return server as T[];
  }
  return local;
}

type KeyValueStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

export type UserScopedStateStorage = {
  getItem: (name: string) => Promise<string | null>;
  setItem: (name: string, value: string) => Promise<void>;
  removeItem: (name: string) => Promise<void>;
};

export function createUserScopedPersist(options: {
  legacyKey: string;
  storage: KeyValueStorage;
}): {
  storage: UserScopedStateStorage;
  bind: (
    userId: string | null,
    actions: {
      resetLocal: () => void;
      rehydrate: () => Promise<unknown> | unknown;
    },
  ) => Promise<boolean>;
  forget: (userId: string) => Promise<void>;
} {
  let userId: string | null = null;
  let suspendWrites = 0;
  let tail: Promise<void> = Promise.resolve();

  const storage: UserScopedStateStorage = {
    getItem: async () => {
      if (!userId) return null;
      return options.storage.getItem(scopedPersistKey(options.legacyKey, userId));
    },
    setItem: async (_name, value) => {
      if (suspendWrites > 0 || !userId) return;
      await options.storage.setItem(scopedPersistKey(options.legacyKey, userId), value);
    },
    removeItem: async () => {
      if (suspendWrites > 0 || !userId) return;
      await options.storage.removeItem(scopedPersistKey(options.legacyKey, userId));
    },
  };

  const bindUnlocked = async (
    nextUserId: string | null,
    actions: {
      resetLocal: () => void;
      rehydrate: () => Promise<unknown> | unknown;
    },
  ): Promise<boolean> => {
    // checkAuth() binds again on screens such as InviteSend. Resetting the
    // same user suspends writes, clears memory, then rehydrates the previous
    // blob, so a step change made while that bind runs is lost.
    if (nextUserId !== null && nextUserId === userId) {
      return false;
    }

    let migratedLegacy = false;
    // Read and migrate while the previous user is still bound and writes are
    // still allowed, so a change made during this await is stored for them.
    // Overlapping binds wait on `tail`, so this decision sees that result.
    if (nextUserId) {
      const [legacy, owner, scoped] = await Promise.all([
        options.storage.getItem(options.legacyKey),
        options.storage.getItem(legacyOwnerStorageKey(options.legacyKey)),
        options.storage.getItem(scopedPersistKey(options.legacyKey, nextUserId)),
      ]);
      const plan = planScopeForUser(options.legacyKey, nextUserId, {
        legacy,
        owner,
        scoped,
      });
      migratedLegacy = plan.migratedLegacy;
      for (const write of plan.writes) {
        await options.storage.setItem(write.key, write.value);
      }
      for (const key of plan.deletes) {
        await options.storage.removeItem(key);
      }
    }

    suspendWrites += 1;
    try {
      userId = nextUserId;
      actions.resetLocal();
    } finally {
      suspendWrites -= 1;
    }

    if (nextUserId) {
      await actions.rehydrate();
    }
    return migratedLegacy;
  };

  return {
    storage,
    bind: (nextUserId, actions) => {
      const run = tail.then(() => bindUnlocked(nextUserId, actions));
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
    forget: async (forgottenUserId: string) => {
      await options.storage.removeItem(
        scopedPersistKey(options.legacyKey, forgottenUserId),
      );
    },
  };
}
