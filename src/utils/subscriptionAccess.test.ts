import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  hasFullSubscriptionAccess,
  shouldShowPostOnboardingPaywallGate,
} from './subscriptionAccess';

describe('hasFullSubscriptionAccess', () => {
  it('grants access for active subscription', () => {
    assert.equal(
      hasFullSubscriptionAccess({
        isSubscribed: true,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
      }),
      true
    );
  });

  it('grants access for shared or admin access without subscription', () => {
    assert.equal(
      hasFullSubscriptionAccess({
        isSubscribed: false,
        isSharedAccessActive: true,
        isAdminAccessActive: false,
      }),
      true
    );
    assert.equal(
      hasFullSubscriptionAccess({
        isSubscribed: false,
        isSharedAccessActive: false,
        isAdminAccessActive: true,
      }),
      true
    );
  });

  it('denies access when no subscription paths are active', () => {
    assert.equal(
      hasFullSubscriptionAccess({
        isSubscribed: false,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
      }),
      false
    );
  });
});

describe('shouldShowPostOnboardingPaywallGate', () => {
  it('shows gate when onboarding is done but user has no access', () => {
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: false,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
      }),
      true
    );
  });

  it('does not show the post-onboarding gate while onboarding is still in progress', () => {
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: false,
        isSubscribed: false,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
      }),
      false
    );
  });

  it('treats an omitted entitlementChecked as not checked', () => {
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: true,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
      }),
      true
    );
  });

  it('does not show gate when subscribed after a confirmed check, or for shared and admin access', () => {
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: true,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
        entitlementChecked: true,
      }),
      false
    );
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: false,
        isSharedAccessActive: true,
        isAdminAccessActive: false,
      }),
      false
    );
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: false,
        isSharedAccessActive: false,
        isAdminAccessActive: true,
      }),
      false
    );
  });

  it('blocks content until RevenueCat has confirmed the entitlement', () => {
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: true,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
        entitlementChecked: false,
      }),
      true
    );
  });

  it('passes the live entitlementChecked flag from sign-in and the subscription screen', () => {
    const root = process.cwd();
    const signIn = fs.readFileSync(path.join(root, 'src/navigation/screens/SignIn.tsx'), 'utf8');
    const subscription = fs.readFileSync(path.join(root, 'src/navigation/screens/Subscription.tsx'), 'utf8');
    const signInCall = signIn.slice(
      signIn.indexOf('shouldShowPostOnboardingPaywallGate({'),
      signIn.indexOf('navigateToHome();')
    );
    const subscriptionCall = subscription.slice(
      subscription.indexOf('shouldShowPostOnboardingPaywallGate({'),
      subscription.indexOf('ScreenNames.TRIAL_WELCOME')
    );
    assert.match(signInCall, /entitlementChecked: subscription\.entitlementChecked/);
    assert.match(subscriptionCall, /entitlementChecked,/);
  });

  it('hides the gate once an entitlement is confirmed', () => {
    assert.equal(
      shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: true,
        isSharedAccessActive: false,
        isAdminAccessActive: false,
        entitlementChecked: true,
      }),
      false
    );
  });
});