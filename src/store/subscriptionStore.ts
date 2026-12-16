import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RestorePurchaseStatus, SubscriptionPlan, SubscriptionProducts } from '../services/iap.service';
import { getIAPProductIds } from '../services/iap.service';
import {
  entitlementProbeForIdentifiedUser,
  subscriptionStatusToPersist,
  type AccessCodeGrantLookup,
  type EntitlementProbe,
  type PersistedSubscriptionStatus,
} from '../services/subscriptionStatusSync';

async function lookupAccessCodeGrant(): Promise<AccessCodeGrantLookup> {
  try {
    const { accessCodeService } = await import('../services/accessCode.service');
    return await accessCodeService.lookupGrantForCurrentUser();
  } catch {
    return 'unavailable';
  }
}

async function persistConfirmedSubscriptionStatus(
  status: PersistedSubscriptionStatus
): Promise<void> {
  try {
    const [{ getCurrentUser }, { userProfileService }] = await Promise.all([
      import('../services/auth.service'),
      import('../services/userProfile.service'),
    ]);
    const user = await getCurrentUser();
    if (user) {
      await userProfileService.syncSubscriptionStatus(user.$id, status);
    }
  } catch {
    // Subscription access should not be blocked by profile sync failures.
  }
}

/**
 * Writes a confirmed RevenueCat result. A miss does not write 'inactive'
 * while an access-code grant is active or the redemption read failed.
 * Returns the status that was written, or null when nothing was written.
 */
async function persistConfirmedEntitlement(
  probe: EntitlementProbe
): Promise<PersistedSubscriptionStatus | null> {
  const grant = probe.kind === 'confirmed' && !probe.hasActiveEntitlement
    ? await lookupAccessCodeGrant()
    : 'none';
  const status = subscriptionStatusToPersist(probe, grant);
  if (status) {
    await persistConfirmedSubscriptionStatus(status);
  }
  return status;
}

interface SubscriptionState {
  isSubscribed: boolean;
  /** True after RevenueCat has answered this session. Not persisted. */
  entitlementChecked: boolean;
  activePlan: SubscriptionPlan | null;
  isLoading: boolean;
  error: string | null;
  products: SubscriptionProducts;
  productsLoading: boolean;
  setSubscribed: (value: boolean) => void;
  checkSubscription: () => Promise<void>;
  loadProducts: () => Promise<void>;
  purchaseSubscription: (productId: string) => Promise<boolean>;
  purchaseSubscriptionForPlan: (plan: SubscriptionPlan) => Promise<boolean>;
  restorePurchases: () => Promise<boolean>;
  presentPaywall: () => Promise<boolean>;
  presentCustomerCenter: () => Promise<void>;
  getRestorePurchaseStatus: () => Promise<RestorePurchaseStatus>;
  resetSubscriptionState: () => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

export const useSubscriptionStore = create<SubscriptionState>()(
  persist(
    (set, get) => ({
      isSubscribed: false,
      entitlementChecked: false,
      activePlan: null,
      isLoading: false,
      error: null,
      products: { monthly: null, yearly: null },
      productsLoading: false,

      loadProducts: async () => {
        const { iapService } = await import('../services/iap.service');
        set({ productsLoading: true });
        try {
          const products = await iapService.fetchSubscriptionProducts();
          set({ products, productsLoading: false });
        } catch (err) {
          console.warn('loadProducts failed:', err);
          set({ productsLoading: false });
        }
      },

      setSubscribed: (value: boolean) => {
        set({
          isSubscribed: value,
          entitlementChecked: true,
          activePlan: value ? get().activePlan : null,
          error: null,
        });
        // RevenueCat customer-info updates are confirmed responses.
        void persistConfirmedEntitlement({ kind: 'confirmed', hasActiveEntitlement: value });
      },

      resetSubscriptionState: () => {
        set({
          isSubscribed: false,
          entitlementChecked: false,
          activePlan: null,
          isLoading: false,
          error: null,
        });
      },

      setLoading: (loading: boolean) => {
        set({ isLoading: loading });
      },

      setError: (error: string | null) => {
        set({ error });
      },

      checkSubscription: async () => {
        const { iapService } = await import('../services/iap.service');
        set({ isLoading: true, error: null });
        try {
          const { getCurrentUser } = await import('../services/auth.service');
          const user = await getCurrentUser();
          if (!user) {
            set({
              isSubscribed: false,
              entitlementChecked: true,
              activePlan: null,
              isLoading: false,
              error: null,
            });
            return;
          }

          const identified = await iapService.identifyUser(user.$id, user.email, user.name);
          const probe = entitlementProbeForIdentifiedUser(
            identified ? iapService.confirmedEntitlementProbe(identified) : null,
          );
          const status = await persistConfirmedEntitlement(probe);
          if (probe.kind !== 'confirmed' || status === null) {
            // Unreachable RevenueCat must not be written as inactive.
            // An active access-code grant also leaves the profile field as-is.
            // Local store entitlement still fails closed for this session;
            // the grant is applied from access_code_redemptions.
            set({
              isSubscribed: false,
              activePlan: null,
              isLoading: false,
              error: null,
              entitlementChecked: true,
            });
            return;
          }
          const activePlan = status === 'active'
            ? await iapService.getActiveSubscriptionPlan()
            : null;
          set({
            isSubscribed: status === 'active',
            entitlementChecked: true,
            activePlan,
            isLoading: false,
            error: null,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to check subscription';
          // A failed check must not leave a stored or guessed entitlement in place,
          // and must not overwrite the profile subscription_status.
          set({
            isSubscribed: false,
            activePlan: null,
            isLoading: false,
            error: message,
            entitlementChecked: true,
          });
        }
      },

      purchaseSubscription: async (productId: string): Promise<boolean> => {
        const { iapService } = await import('../services/iap.service');
        set({ isLoading: true, error: null });
        try {
          const success = await iapService.purchaseSubscription(productId);
          if (success) {
            const { monthly, yearly } = getIAPProductIds();
            const activePlan = productId === yearly ? 'yearly' : productId === monthly ? 'monthly' : null;
            set({
              isSubscribed: true,
              entitlementChecked: true,
              activePlan,
              isLoading: false,
              error: null,
            });
            void persistConfirmedSubscriptionStatus('active');
          } else {
            set({ isLoading: false });
          }
          return success;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Purchase failed';
          set({ isLoading: false, error: message });
          return false;
        }
      },

      purchaseSubscriptionForPlan: async (plan: SubscriptionPlan): Promise<boolean> => {
        const { products } = get();
        const productId = products[plan]?.productId ?? getIAPProductIds()[plan];
        return get().purchaseSubscription(productId);
      },

      restorePurchases: async (): Promise<boolean> => {
        const { iapService } = await import('../services/iap.service');
        set({ isLoading: true, error: null });
        try {
          const success = await iapService.restorePurchases();
          if (success) {
            const activePlan = await iapService.getActiveSubscriptionPlan();
            set({
              isSubscribed: true,
              entitlementChecked: true,
              activePlan,
              isLoading: false,
              error: null,
            });
            void persistConfirmedSubscriptionStatus('active');
          } else {
            set({ isLoading: false });
          }
          return success;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Restore failed';
          set({ isLoading: false, error: message });
          return false;
        }
      },

      presentPaywall: async (): Promise<boolean> => {
        const { iapService } = await import('../services/iap.service');
        set({ isLoading: true, error: null });
        try {
          const success = await iapService.presentPaywall();
          const activePlan = success ? await iapService.getActiveSubscriptionPlan() : null;
          set({
            isSubscribed: success,
            entitlementChecked: true,
            activePlan,
            isLoading: false,
            error: null,
          });
          // presentPaywall returns false only after a confirmed customer record
          // with no active entitlement. Unreachable checks throw instead.
          // A miss still skips the inactive write while an access-code grant exists.
          void persistConfirmedEntitlement({ kind: 'confirmed', hasActiveEntitlement: success });
          return success;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unable to present paywall';
          set({ isLoading: false, error: message });
          return false;
        }
      },

      presentCustomerCenter: async (): Promise<void> => {
        const { iapService } = await import('../services/iap.service');
        set({ isLoading: true, error: null });
        try {
          await iapService.presentCustomerCenter();
          const probe = await iapService.probeCurrentEntitlement();
          const status = await persistConfirmedEntitlement(probe);
          if (probe.kind !== 'confirmed') {
            set({ isLoading: false });
            return;
          }
          if (status === null) {
            // Confirmed miss. Skip the profile write when a grant is active
            // or the redemption read failed, and clear the RevenueCat flag.
            set({
              isSubscribed: false,
              activePlan: null,
              entitlementChecked: true,
              isLoading: false,
            });
            return;
          }
          const activePlan = status === 'active'
            ? await iapService.getActiveSubscriptionPlan()
            : null;
          set({
            isSubscribed: status === 'active',
            entitlementChecked: true,
            activePlan,
            isLoading: false,
            error: null,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Unable to open subscription center';
          set({ isLoading: false, error: message });
        }
      },

      getRestorePurchaseStatus: async (): Promise<RestorePurchaseStatus> => {
        const { iapService } = await import('../services/iap.service');
        return iapService.getRestorePurchaseStatus();
      },
    }),
    {
      name: 'subscription-storage',
      storage: createJSONStorage(() => AsyncStorage),
      // Access is never restored from disk. A previous install can persist
      // isSubscribed: true after the store entitlement has lapsed.
      partialize: () => ({}),
      merge: (persisted, current) => {
        const stored = { ...((persisted ?? {}) as Partial<SubscriptionState>) };
        delete stored.isSubscribed;
        delete stored.activePlan;
        delete stored.entitlementChecked;
        return {
          ...current,
          ...stored,
          isSubscribed: current.isSubscribed,
          activePlan: current.activePlan,
          entitlementChecked: current.entitlementChecked,
        };
      },
    }
  )
);
