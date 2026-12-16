export type KeyValueStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export const REGISTRATION_LOG_KEY = '@nevermore:meta_registration_logged_user_ids';

export type RegistrationLog = {
  has: (userId: string) => Promise<boolean>;
  add: (userId: string) => Promise<void>;
};

async function readIds(store: KeyValueStore, key: string): Promise<string[]> {
  try {
    const raw = await store.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
  } catch {
    return [];
  }
}

/** Per-user ids this device has already sent CompletedRegistration for. */
export function createRegistrationLog(
  store: KeyValueStore,
  key: string = REGISTRATION_LOG_KEY
): RegistrationLog {
  return {
    async has(userId: string): Promise<boolean> {
      if (!userId) return false;
      const ids = await readIds(store, key);
      return ids.includes(userId);
    },
    async add(userId: string): Promise<void> {
      if (!userId) return;
      const ids = await readIds(store, key);
      if (ids.includes(userId)) return;
      ids.push(userId);
      await store.setItem(key, JSON.stringify(ids));
    },
  };
}
