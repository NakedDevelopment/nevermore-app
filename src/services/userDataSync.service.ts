import type { Models } from 'react-native-appwrite';
import { account } from './appwrite.config';
import { createUserDataSync } from './userDataSync.logic';

export type { SyncedBookmark, SyncedUserData } from './userDataSync.logic';

export const userDataSyncService = createUserDataSync({
  getPrefs: () => account.getPrefs() as Promise<Record<string, unknown>>,
  updatePrefs: async (prefs) => {
    await account.updatePrefs(prefs as Models.Preferences);
  },
});
