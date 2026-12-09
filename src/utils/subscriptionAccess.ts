export type SubscriptionAccessInput = {
  isSubscribed: boolean;
  isSharedAccessActive: boolean;
  isAdminAccessActive: boolean;
};

/** Full app access requires an active store subscription (incl. intro trial), shared access, or admin access. */
export function hasFullSubscriptionAccess(input: SubscriptionAccessInput): boolean {
  return input.isSubscribed || input.isSharedAccessActive || input.isAdminAccessActive;
}

/**
 * After onboarding, users without a confirmed entitlement, shared access, or admin
 * access should see the RevenueCat paywall gate instead of content.
 * entitlementChecked must be true before a subscription flag counts. Omitting it
 * means this session has not checked RevenueCat.
 */
export function shouldShowPostOnboardingPaywallGate(input: {
  isOnboardingComplete: boolean;
  isSubscribed: boolean;
  isSharedAccessActive: boolean;
  isAdminAccessActive: boolean;
  entitlementChecked?: boolean;
}): boolean {
  if (!input.isOnboardingComplete) return false;
  if (input.isSharedAccessActive || input.isAdminAccessActive) return false;
  if (input.entitlementChecked !== true) return true;
  return !input.isSubscribed;
}