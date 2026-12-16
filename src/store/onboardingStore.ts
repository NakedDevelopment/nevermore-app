import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createUserScopedPersist } from './userScopedPersist';

export const ONBOARDING_STORAGE_KEY = 'onboarding-storage';

const onboardingPersist = createUserScopedPersist({
  legacyKey: ONBOARDING_STORAGE_KEY,
  storage: {
    getItem: (key) => AsyncStorage.getItem(key),
    setItem: (key, value) => AsyncStorage.setItem(key, value),
    removeItem: (key) => AsyncStorage.removeItem(key),
  },
});

const signedOutOnboarding = {
  isOnboardingComplete: false,
  currentOnboardingStep: null as string | null,
};

interface OnboardingState {
  isOnboardingComplete: boolean;
  currentOnboardingStep: string | null;
  setCurrentStep: (step: string) => void;
  completeOnboarding: () => void;
  resetOnboarding: () => void;
}

export const useOnboardingStore = create<OnboardingState>()(
  persist(
    (set) => ({
      isOnboardingComplete: false,
      currentOnboardingStep: null,
      
      setCurrentStep: (step: string) => {
        set({ currentOnboardingStep: step });
      },
      
      completeOnboarding: () => {
        set({ 
          isOnboardingComplete: true, 
          currentOnboardingStep: null 
        });
      },
      
      resetOnboarding: () => {
        set({ 
          isOnboardingComplete: false, 
          currentOnboardingStep: null 
        });
      },
    }),
    {
      name: ONBOARDING_STORAGE_KEY,
      storage: createJSONStorage(() => onboardingPersist.storage),
      skipHydration: true,
    }
  )
);

export async function bindOnboardingToUser(userId: string | null): Promise<void> {
  await onboardingPersist.bind(userId, {
    resetLocal: () => {
      useOnboardingStore.setState(signedOutOnboarding);
    },
    rehydrate: () => useOnboardingStore.persist.rehydrate(),
  });
}

export async function forgetOnboarding(userId: string): Promise<void> {
  await onboardingPersist.forget(userId);
}

