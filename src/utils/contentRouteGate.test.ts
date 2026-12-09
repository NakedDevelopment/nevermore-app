import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ScreenNames } from '../constants/ScreenNames';
import {
  bookmarkPressDestination,
  isContentRoute,
  resolveContentDeepLink,
} from './contentRouteGate';

const ONBOARDING_STEPS = [
  ScreenNames.PERMISSION,
  ScreenNames.PURPOSE,
  ScreenNames.NICKNAME,
  ScreenNames.INVITE,
  ScreenNames.INVITE_SEND,
  ScreenNames.TRIAL_WELCOME,
  ScreenNames.NOTIFICATION_OPT_IN,
];

const locked = {
  isSubscribed: false,
  isSharedAccessActive: false,
  isAdminAccessActive: false,
  entitlementChecked: true as boolean | undefined,
  onboardingSteps: ONBOARDING_STEPS,
};

describe('resolveContentDeepLink', () => {
  it('blocks a /home link during onboarding when there is no entitlement', () => {
    const decision = resolveContentDeepLink({
      ...locked,
      path: 'nevermoreapp://home',
      isOnboardingComplete: false,
      onboardingStep: ScreenNames.TRIAL_WELCOME,
    });
    assert.deepEqual(decision, { kind: 'block', route: ScreenNames.TRIAL_WELCOME });
  });

  it('blocks nested content links the same way', () => {
    for (const url of [
      '/home',
      'home/feed',
      'https://app.nevermoreapp.com/home/forty-day',
      'nevermoreapp://home/bookmarks',
    ]) {
      const decision = resolveContentDeepLink({
        ...locked,
        path: url,
        isOnboardingComplete: false,
        onboardingStep: ScreenNames.INVITE_SEND,
      });
      assert.equal(decision.kind, 'block');
      if (decision.kind === 'block') {
        assert.equal(decision.route, ScreenNames.INVITE_SEND);
      }
    }
  });

  it('keeps a home link on the opt-in step instead of opening content', () => {
    const decision = resolveContentDeepLink({
      ...locked,
      path: '/home',
      isOnboardingComplete: false,
      onboardingStep: ScreenNames.NOTIFICATION_OPT_IN,
    });
    assert.deepEqual(decision, { kind: 'block', route: ScreenNames.NOTIFICATION_OPT_IN });
    assert.equal(isContentRoute(ScreenNames.NOTIFICATION_OPT_IN), false);
  });

  it('allows home when a store entitlement is confirmed', () => {
    const decision = resolveContentDeepLink({
      ...locked,
      path: '/home',
      isSubscribed: true,
      entitlementChecked: true,
      isOnboardingComplete: false,
      onboardingStep: ScreenNames.NOTIFICATION_OPT_IN,
    });
    assert.deepEqual(decision, { kind: 'allow', route: ScreenNames.HOME_TABS });
  });

  it('treats an omitted entitlement check as not checked', () => {
    const decision = resolveContentDeepLink({
      ...locked,
      path: '/home',
      isSubscribed: true,
      entitlementChecked: undefined,
      isOnboardingComplete: true,
      onboardingStep: null,
    });
    assert.deepEqual(decision, { kind: 'block', route: ScreenNames.TRIAL_EXPIRED });
  });

  it('allows home for shared or admin access without a store check', () => {
    const shared = resolveContentDeepLink({
      ...locked,
      path: '/home/feed',
      isSharedAccessActive: true,
      entitlementChecked: undefined,
      isOnboardingComplete: false,
      onboardingStep: ScreenNames.INVITE,
    });
    const admin = resolveContentDeepLink({
      ...locked,
      path: '/home',
      isAdminAccessActive: true,
      entitlementChecked: undefined,
      isOnboardingComplete: true,
      onboardingStep: null,
    });
    assert.equal(shared.kind, 'allow');
    assert.equal(admin.kind, 'allow');
  });

  it('sends a finished user without access to the paywall', () => {
    const decision = resolveContentDeepLink({
      ...locked,
      path: '/home',
      isOnboardingComplete: true,
      onboardingStep: null,
    });
    assert.deepEqual(decision, { kind: 'block', route: ScreenNames.TRIAL_EXPIRED });
  });

  it('leaves non-content links alone', () => {
    const decision = resolveContentDeepLink({
      ...locked,
      path: 'nevermoreapp://invite?token=abc',
      isOnboardingComplete: false,
      onboardingStep: ScreenNames.PERMISSION,
    });
    assert.deepEqual(decision, { kind: 'ignore' });
  });
});

describe('bookmarkPressDestination', () => {
  it('opens details only with access and otherwise shows the paywall', () => {
    assert.equal(bookmarkPressDestination(true), 'details');
    assert.equal(bookmarkPressDestination(false), 'paywall');
  });

  it('is what the bookmark screen uses before opening temptation details', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/navigation/screens/Bookmark.tsx'),
      'utf8'
    );
    const press = source.slice(
      source.indexOf('const handleBookmarkPress'),
      source.indexOf('const handleRemoveBookmark')
    );
    assert.match(press, /bookmarkPressDestination\(hasFullAccess\)/);
    assert.match(press, /setSubscriptionPopupVisible\(true\)/);
    assert.match(press, /ScreenNames\.TEMPTATION_DETAILS/);
    assert.match(source, /<SubscriptionPopup/);
  });
});
