import { create } from 'zustand';
import { Models } from 'react-native-appwrite';
import * as authService from '../services/auth.service';
import { useBookmarkStore, bindBookmarksToUser, forgetBookmarks } from './bookmarkStore';
import { useFortyDayStore, bindFortyDayProgressToUser, forgetFortyDayProgress } from './fortyDayStore';
import { useOnboardingStore, bindOnboardingToUser, forgetOnboarding } from './onboardingStore';
import { useTrialStore, bindTrialToUser, forgetTrial, syncTrialFromUserProfile } from './trialStore';
import { useSharedAccessStore } from './sharedAccessStore';
import { useAdminAccessStore } from './adminAccessStore';
import { useSubscriptionStore } from './subscriptionStore';
import { usePushNotificationStore, bindPushNotificationsToUser, forgetPushNotifications } from './pushNotificationStore';
import { bindPurposeToUser, clearPurposeValue, forgetPurpose } from './userPurpose';
import { identifyOneSignalUser, logoutOneSignal } from '../services/onesignal.service';
import { cancelScheduledDailyPushes } from '../services/dailyPushScheduler.service';
import { ScreenNames } from '../constants/ScreenNames';
import { usePendingInviteStore } from './pendingInvite.store';
import { codeRedemptionService } from '../services/codeRedemption.service';
import { showSuccessNotification } from '../services/notifications';

function hasPendingInvitationLink(): boolean {
  return Boolean(usePendingInviteStore.getState().incomingToken?.trim());
}

function hasTypedInvitation(): boolean {
  return usePendingInviteStore.getState().codeKind === 'invitation';
}

async function bindLocalDataToUser(userId: string | null): Promise<void> {
  await bindBookmarksToUser(userId);
  await bindFortyDayProgressToUser(userId);
  await bindOnboardingToUser(userId);
  await bindTrialToUser(userId);
  await bindPushNotificationsToUser(userId);
  await bindPurposeToUser(userId);
}

async function forgetLocalData(userId: string): Promise<void> {
  await forgetBookmarks(userId);
  await forgetFortyDayProgress(userId);
  await forgetOnboarding(userId);
  await forgetTrial(userId);
  await forgetPushNotifications(userId);
  await forgetPurpose(userId);
}

function linkPushIdentity(userId: string, email?: string | null): void {
  void identifyOneSignalUser(userId, email);
}

async function unlinkPushIdentity(): Promise<void> {
  await logoutOneSignal();
}

/** Drop the previous account's in-memory grants before the next user is shown. */
function releasePreviousAccountGrants(nextUserId: string): void {
  const previousUserId = useAuthStore.getState().user?.$id ?? null;
  if (previousUserId === nextUserId) return;
  useSubscriptionStore.getState().resetSubscriptionState();
  useSharedAccessStore.getState().clearSharedAccess();
  useAdminAccessStore.getState().clearAdminAccess();
}

// Redeems a code the user typed into RedeemInviteCode before they had an
// account — either a subscriber's shared-access invitation or an
// administrator-issued access code; codeRedemptionService figures out which.
// Redeeming either needs an authenticated session either way, so this runs
// right after sign-up/sign-in rather than at code-entry time. Non-fatal on
// failure — a bad/expired code shouldn't block a normal sign-up or sign-in.
async function redeemPendingCodeIfAny(userId: string): Promise<void> {
  const code = usePendingInviteStore.getState().code;
  if (!code) {
    return;
  }
  try {
    const result = await codeRedemptionService.redeemCode(code, userId);
    if (result.ok && result.kind === 'invitation') {
      showSuccessNotification(
        "You've successfully joined their Nevermore support circle.",
        'Invitation Accepted'
      );
    } else if (result.ok && result.kind === 'access_code') {
      showSuccessNotification(
        'Your access has been activated.',
        'Access Granted'
      );
    }
  } catch {
    // Swallow — the code may have been used/expired/deactivated since it was checked.
  } finally {
    usePendingInviteStore.getState().clear();
  }
}

interface AuthState {
  user: Models.User<Models.Preferences> | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;

  // Actions
  signUp: (email: string, password: string, name?: string, nickname?: string, type?: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  checkAuth: () => Promise<void>;
  clearError: () => void;
  sendPasswordRecovery: (email: string) => Promise<void>;
  sendMagicURLLogin: (email: string) => Promise<void>;
  createMagicURLSession: (userId: string, secret: string) => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isLoading: false,
  isAuthenticated: false,
  error: null,

  signUp: async (email: string, password: string, name?: string, nickname?: string, type?: string) => {
    set({ isLoading: true, error: null });
    try {
      const user = await authService.signUp({ email, password, name, nickname, type });
      const invitationLinkPending = hasPendingInvitationLink();
      const typedInvitationPending = hasTypedInvitation();
      void import('../services/reportRegistration').then(({ reportRegistration }) =>
        reportRegistration({
          kind: 'password_sign_up',
          invitationLinkPending,
          typedInvitationPending,
          userId: user.$id,
          profileExisted: false,
        })
      );
      releasePreviousAccountGrants(user.$id);
      await bindLocalDataToUser(user.$id);
      // A new account does not keep a legacy device blob migrated onto this first sign-in.
      await clearPurposeValue();
      useTrialStore.getState().resetTrial();
      usePushNotificationStore.getState().resetPushNotificationState();
      useOnboardingStore.getState().resetOnboarding();
      useOnboardingStore.getState().setCurrentStep(ScreenNames.PERMISSION);
      await syncTrialFromUserProfile(user.$id);
      await redeemPendingCodeIfAny(user.$id);
      await useSharedAccessStore.getState().refreshSharedAccess();
      await useAdminAccessStore.getState().refreshAdminAccess();
      await useBookmarkStore.getState().hydrateFromBackend();
      await useFortyDayStore.getState().hydrateProgressFromBackend();
      await useSubscriptionStore.getState().checkSubscription();
      linkPushIdentity(user.$id, user.email);
      set({ user, isAuthenticated: true, isLoading: false });
    } catch (error: any) {
      await bindLocalDataToUser(null).catch(() => {});
      set({
        error: error.message || 'Failed to sign up',
        isLoading: false,
        isAuthenticated: false
      });
      throw error;
    }
  },

  signIn: async (email: string, password: string) => {
    set({ isLoading: true, error: null });
    try {
      await authService.signIn(email, password);
      const user = await authService.getCurrentUser();
      if (!user) {
        throw new Error('No authenticated user after sign in');
      }
      releasePreviousAccountGrants(user.$id);
      await bindLocalDataToUser(user.$id);
      await syncTrialFromUserProfile(user.$id);
      await redeemPendingCodeIfAny(user.$id);
      await useSharedAccessStore.getState().refreshSharedAccess();
      await useAdminAccessStore.getState().refreshAdminAccess();
      await useBookmarkStore.getState().hydrateFromBackend();
      await useFortyDayStore.getState().hydrateProgressFromBackend();
      await useSubscriptionStore.getState().checkSubscription();
      // Existing users who sign in do not repeat onboarding.
      useOnboardingStore.getState().completeOnboarding();
      linkPushIdentity(user.$id, user.email);
      set({ user, isAuthenticated: true, isLoading: false });
    } catch (error: any) {
      await bindLocalDataToUser(null).catch(() => {});
      set({
        error: error.message || 'Failed to sign in',
        isLoading: false,
        isAuthenticated: false
      });
      throw error;
    }
  },

  signOut: async () => {
    set({ isLoading: true, error: null, user: null, isAuthenticated: false });
    try {
      await import('../contexts/AudioPlayerProvider').then(({ stopAllAudioPlayback }) => stopAllAudioPlayback());
      await authService.signOut();
      await import('../services/iap.service').then(({ iapService }) => iapService.logOut());
      await cancelScheduledDailyPushes();
      await unlinkPushIdentity();

      // Unbind before resetting so the reset cannot overwrite that user's saved blob.
      await bindLocalDataToUser(null);
      useOnboardingStore.getState().resetOnboarding();
      useTrialStore.getState().resetTrial();
      useSharedAccessStore.getState().clearSharedAccess();
      useAdminAccessStore.getState().clearAdminAccess();
      useSubscriptionStore.getState().resetSubscriptionState();
      usePushNotificationStore.getState().resetPushNotificationState();

      set({ user: null, isAuthenticated: false, isLoading: false });
    } catch (error: any) {
      await import('../contexts/AudioPlayerProvider').then(({ stopAllAudioPlayback }) => stopAllAudioPlayback());
      await cancelScheduledDailyPushes().catch(() => {});
      await unlinkPushIdentity().catch(() => {});
      await bindLocalDataToUser(null).catch(() => {});
      useOnboardingStore.getState().resetOnboarding();
      useTrialStore.getState().resetTrial();
      useSharedAccessStore.getState().clearSharedAccess();
      useAdminAccessStore.getState().clearAdminAccess();
      useSubscriptionStore.getState().resetSubscriptionState();
      usePushNotificationStore.getState().resetPushNotificationState();
      set({
        error: error.message || 'Failed to sign out',
        isLoading: false
      });
      set({ user: null, isAuthenticated: false });
    }
  },

  deleteAccount: async () => {
    const userId = useAuthStore.getState().user?.$id;
    set({ isLoading: true, error: null });
    try {
      await import('../contexts/AudioPlayerProvider').then(({ stopAllAudioPlayback }) => stopAllAudioPlayback());
      await authService.deleteAccount();
      // The account is already gone. A store-logout failure must not skip cancellation.
      await import('../services/iap.service').then(({ iapService }) => iapService.logOut()).catch(() => {});
      await cancelScheduledDailyPushes().catch(() => {});
      await unlinkPushIdentity().catch(() => {});

      await bindLocalDataToUser(null).catch(() => {});
      if (userId) {
        await forgetLocalData(userId).catch(() => {});
      }
      useBookmarkStore.getState().clearBookmarks();
      useFortyDayStore.getState().clearProgress();
      useOnboardingStore.getState().resetOnboarding();
      useTrialStore.getState().resetTrial();
      useSharedAccessStore.getState().clearSharedAccess();
      useAdminAccessStore.getState().clearAdminAccess();
      useSubscriptionStore.getState().resetSubscriptionState();
      usePushNotificationStore.getState().resetPushNotificationState();

      set({ user: null, isAuthenticated: false, isLoading: false });
    } catch (error: any) {
      set({
        error: error.message || 'Failed to delete account',
        isLoading: false
      });
      throw error;
    }
  },

  checkAuth: async () => {
    set({ isLoading: true });
    try {
      const user = await authService.getCurrentUser();
      if (user) {
        releasePreviousAccountGrants(user.$id);
        await bindLocalDataToUser(user.$id);
        await syncTrialFromUserProfile(user.$id);
        await useSharedAccessStore.getState().refreshSharedAccess();
        await useAdminAccessStore.getState().refreshAdminAccess();
        await useBookmarkStore.getState().hydrateFromBackend();
        await useFortyDayStore.getState().hydrateProgressFromBackend();
        await useSubscriptionStore.getState().checkSubscription();
        linkPushIdentity(user.$id, user.email);
        set({ user, isAuthenticated: true, isLoading: false });
      } else {
        set({ user: null, isAuthenticated: false });
        await import('../contexts/AudioPlayerProvider').then(({ stopAllAudioPlayback }) => stopAllAudioPlayback());
        await import('../services/iap.service').then(({ iapService }) => iapService.logOut()).catch(() => {});
        await unlinkPushIdentity().catch(() => {});
        await bindLocalDataToUser(null);
        useSharedAccessStore.getState().clearSharedAccess();
        useAdminAccessStore.getState().clearAdminAccess();
        useSubscriptionStore.getState().resetSubscriptionState();
        set({ user: null, isAuthenticated: false, isLoading: false });
      }
    } catch (error) {
      set({ user: null, isAuthenticated: false });
      await import('../contexts/AudioPlayerProvider').then(({ stopAllAudioPlayback }) => stopAllAudioPlayback());
      await import('../services/iap.service').then(({ iapService }) => iapService.logOut()).catch(() => {});
      await unlinkPushIdentity().catch(() => {});
      await bindLocalDataToUser(null).catch(() => {});
      useSubscriptionStore.getState().resetSubscriptionState();
      set({ user: null, isAuthenticated: false, isLoading: false });
    }
  },

  clearError: () => {
    set({ error: null });
  },

  sendPasswordRecovery: async (email: string) => {
    set({ isLoading: true, error: null });
    try {
      await authService.createPasswordRecovery(email);
      set({ isLoading: false });
    } catch (error: any) {
      set({
        error: error.message || 'Failed to send recovery email',
        isLoading: false
      });
      throw error;
    }
  },

  sendMagicURLLogin: async (email: string) => {
    set({ isLoading: true, error: null });
    try {
      await authService.createMagicURLToken(email);
      set({ isLoading: false });
    } catch (error: any) {
      set({
        error: error.message || 'Failed to send magic URL email',
        isLoading: false
      });
      throw error;
    }
  },

  createMagicURLSession: async (userId: string, secret: string) => {
    set({ isLoading: true, error: null });
    try {
      const { profileExisted } = await authService.createMagicURLSession(userId, secret);
      const user = await authService.getCurrentUser();
      if (!user) {
        throw new Error('No authenticated user after magic URL session');
      }
      const invitationLinkPending = hasPendingInvitationLink();
      const typedInvitationPending = hasTypedInvitation();
      void import('../services/reportRegistration').then(({ reportRegistration }) =>
        reportRegistration({
          kind: 'magic_session',
          invitationLinkPending,
          typedInvitationPending,
          userId: user.$id,
          profileExisted,
        })
      );
      releasePreviousAccountGrants(user.$id);
      await bindLocalDataToUser(user.$id);
      await syncTrialFromUserProfile(user.$id);
      await redeemPendingCodeIfAny(user.$id);
      await useSharedAccessStore.getState().refreshSharedAccess();
      await useAdminAccessStore.getState().refreshAdminAccess();
      await useBookmarkStore.getState().hydrateFromBackend();
      await useFortyDayStore.getState().hydrateProgressFromBackend();
      await useSubscriptionStore.getState().checkSubscription();
      // Existing users who arrive by magic link do not repeat onboarding.
      useOnboardingStore.getState().completeOnboarding();
      linkPushIdentity(user.$id, user.email);
      set({ user, isAuthenticated: true, isLoading: false });
    } catch (error: any) {
      await bindLocalDataToUser(null).catch(() => {});
      set({
        error: error.message || 'Failed to create session',
        isLoading: false,
        isAuthenticated: false
      });
      throw error;
    }
  },
}));
