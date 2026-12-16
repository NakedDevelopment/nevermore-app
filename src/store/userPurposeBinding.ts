import { createUserScopedPersist } from './userScopedPersist';

export const PURPOSE_STORAGE_KEY = '@nevermore:user_purpose';

export type StoredPurpose = 'seek-help' | 'help-someone';

type KeyValueStorage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

export function isStoredPurpose(value: string | null | undefined): value is StoredPurpose {
  return value === 'seek-help' || value === 'help-someone';
}

/**
 * Purpose is a raw string, not a zustand envelope. The scoped persist
 * controller still owns the key, the legacy migration, and sign-out.
 */
export function createPurposeBinding(storage: KeyValueStorage) {
  let memory: StoredPurpose | null = null;
  const scoped = createUserScopedPersist({
    legacyKey: PURPOSE_STORAGE_KEY,
    storage,
  });

  const remember = (raw: string | null) => {
    memory = isStoredPurpose(raw) ? raw : null;
    return memory;
  };

  return {
    bind: (userId: string | null) =>
      scoped.bind(userId, {
        resetLocal: () => {
          memory = null;
        },
        rehydrate: async () => {
          remember(await scoped.storage.getItem(PURPOSE_STORAGE_KEY));
        },
      }),
    forget: (userId: string) => scoped.forget(userId),
    read: async (): Promise<StoredPurpose | null> => {
      return remember(await scoped.storage.getItem(PURPOSE_STORAGE_KEY));
    },
    save: async (purpose: StoredPurpose) => {
      memory = purpose;
      await scoped.storage.setItem(PURPOSE_STORAGE_KEY, purpose);
    },
    clear: async () => {
      memory = null;
      await scoped.storage.removeItem(PURPOSE_STORAGE_KEY);
    },
  };
}
