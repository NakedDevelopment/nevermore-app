import { ScreenNames } from '../constants/ScreenNames';

const CONTENT_PATH_ROOTS = new Set(['home', 'feed', 'forty-day', 'bookmarks']);

const CONTENT_ROUTES = new Set<string>([
  ScreenNames.HOME_TABS,
  ScreenNames.HOME,
  ScreenNames.FORTY_DAY,
  ScreenNames.BOOKMARK,
  ScreenNames.TEMPTATION_DETAILS,
  ScreenNames.TRANSCRIPT,
]);

export type ContentAccessInput = {
  isSubscribed: boolean;
  isSharedAccessActive: boolean;
  isAdminAccessActive: boolean;
  /** Omitted means this session has not confirmed a store entitlement. */
  entitlementChecked?: boolean;
};

/** Store access counts only after RevenueCat has been checked. Shared and admin access do not. */
export function hasConfirmedContentAccess(input: ContentAccessInput): boolean {
  if (input.isSharedAccessActive || input.isAdminAccessActive) return true;
  if (input.entitlementChecked !== true) return false;
  return input.isSubscribed;
}

export function isContentRoute(routeName: string | null | undefined): boolean {
  return !!routeName && CONTENT_ROUTES.has(routeName);
}

/** First path segment of a linking path or a nevermoreapp / https URL. */
export function deepLinkPathRoot(urlOrPath: string): string {
  const raw = urlOrPath.trim();
  const withoutQuery = raw.split('?')[0] ?? '';
  if (withoutQuery.includes('://')) {
    try {
      const parsed = new URL(withoutQuery);
      if (parsed.protocol === 'nevermoreapp:') {
        const host = parsed.hostname;
        const rest = parsed.pathname.replace(/^\/+/, '');
        const combined = [host, rest].filter(Boolean).join('/');
        return combined.split('/').filter(Boolean)[0] ?? '';
      }
      return parsed.pathname.replace(/^\/+/, '').split('/').filter(Boolean)[0] ?? '';
    } catch {
      // Fall through to a plain path.
    }
  }
  return withoutQuery.replace(/^\/+/, '').split('/').filter(Boolean)[0] ?? '';
}

export function isContentDeepLink(urlOrPath: string): boolean {
  return CONTENT_PATH_ROOTS.has(deepLinkPathRoot(urlOrPath));
}

export type ContentDeepLinkDecision =
  | { kind: 'ignore' }
  | { kind: 'allow'; route: ScreenNames.HOME_TABS }
  | { kind: 'block'; route: string };

/**
 * Content deep links (home, feed, forty-day, bookmarks) open Home only with
 * confirmed access. Otherwise onboarding stays on its current step, and a
 * finished user stays on the paywall. Other links are left to their own handlers.
 */
export function resolveContentDeepLink(
  input: ContentAccessInput & {
    path: string;
    isOnboardingComplete: boolean;
    onboardingStep: string | null;
    onboardingSteps: readonly string[];
  }
): ContentDeepLinkDecision {
  if (!isContentDeepLink(input.path)) return { kind: 'ignore' };
  if (hasConfirmedContentAccess(input)) {
    return { kind: 'allow', route: ScreenNames.HOME_TABS };
  }
  if (!input.isOnboardingComplete) {
    const step =
      input.onboardingStep && input.onboardingSteps.includes(input.onboardingStep)
        ? input.onboardingStep
        : input.onboardingSteps[0] ?? ScreenNames.PERMISSION;
    return { kind: 'block', route: step };
  }
  return { kind: 'block', route: ScreenNames.TRIAL_EXPIRED };
}

/** Bookmark rows open temptation details only when the reader already has access. */
export function bookmarkPressDestination(hasFullAccess: boolean): 'details' | 'paywall' {
  return hasFullAccess ? 'details' : 'paywall';
}
