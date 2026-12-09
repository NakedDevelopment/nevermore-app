import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { userProfileService } from '../services/userProfile.service';

/**
 * Records when a store trial was started. This timestamp does not grant access.
 * Access is an active RevenueCat entitlement, shared access, or admin access.
 */
interface TrialState {
  trialStartDate: string | null;
  /** Persists trial start to Appwrite and local store (idempotent). */
  startTrial: (authId: string) => Promise<void>;
  resetTrial: () => void;
}

export async function waitForTrialStoreHydration(): Promise<void> {
  if (useTrialStore.persist.hasHydrated()) return;
  return new Promise((resolve) => {
    const unsub = useTrialStore.persist.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });
}

/**
 * Mirrors an existing trial_started_at from the user profile.
 * Does not start a trial and does not grant access.
 */
export async function syncTrialFromUserProfile(authId: string): Promise<void> {
  await waitForTrialStoreHydration();
  try {
    const profile = await userProfileService.getUserProfileByAuthId(authId);
    if (!profile?.$id || !profile.trial_started_at) {
      return;
    }
    useTrialStore.setState({ trialStartDate: profile.trial_started_at });
  } catch (e) {
    console.error('syncTrialFromUserProfile error:', e);
  }
}

export const useTrialStore = create<TrialState>()(
  persist(
    (set, get) => ({
      trialStartDate: null,

      startTrial: async (authId: string) => {
        const { trialStartDate } = get();
        if (trialStartDate) return;

        let iso: string | null = null;
        try {
          iso = await userProfileService.ensureTrialStarted(authId);
        } catch (e) {
          console.error('startTrial ensureTrialStarted error:', e);
        }

        if (iso) {
          set({ trialStartDate: iso });
        } else {
          set({ trialStartDate: new Date().toISOString() });
        }
      },

      resetTrial: () => {
        set({ trialStartDate: null });
      },
    }),
    {
      name: 'trial-storage',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ trialStartDate: state.trialStartDate }),
    }
  )
);
