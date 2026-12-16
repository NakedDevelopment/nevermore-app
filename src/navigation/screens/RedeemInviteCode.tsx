import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  StatusBar,
  KeyboardAvoidingView,
  Platform,
  ImageBackground,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { RouteProp, useIsFocused, useRoute } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ArrowLeftIcon from '../../assets/icons/arrow-left';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { ScreenNames } from '../../constants/ScreenNames';
import { RootStackParamList, useAppNavigation } from '../../hooks/useAppNavigation';
import { codeRedemptionService } from '../../services/codeRedemption.service';
import { invitationService } from '../../services/invitation.service';
import { showSuccessNotification } from '../../services/notifications';
import { reportUnconfiguredCodeCheck } from '../../services/unconfiguredCodeCheck';
import { useAdminAccessStore } from '../../store/adminAccessStore';
import { useAuthStore } from '../../store/authStore';
import { useOnboardingStore } from '../../store/onboardingStore';
import { usePendingInviteStore } from '../../store/pendingInvite.store';
import { useSharedAccessStore } from '../../store/sharedAccessStore';
import { useSubscriptionStore } from '../../store/subscriptionStore';
import { centeredWrappingRow, scaledFont, wrappingItem } from '../maxFontLayout';
import { shouldShowPostOnboardingPaywallGate } from '../../utils/subscriptionAccess';
import {
  INVITE_CHECK_FAILED_MESSAGE,
  InviteCheckPresentation,
  continueShouldRecheck,
  inviteCheckEffectKey,
  presentInviteCheck,
  resolveInviteTokenWithRetry,
  shouldRerunInviteCheck,
} from '../inviteLink';

// Entry point for someone who received either a subscriber's shared-access
// invitation or an administrator-issued access code (pilot/research/bulk/
// promo) — the recipient never has to know which. Acceptance no longer
// depends on a deep link surviving the app-store round trip: the recipient
// installs Nevermore, opens it, and types the code from their email here
// instead. Redemption happens automatically right after they sign up/in (see
// authStore) since accepting either kind of code requires an authenticated
// session either way, so the code is held in pendingInvite.store until then
// and the user never has to re-enter it.
const INVITATION_ERROR_MESSAGES: Record<string, string> = {
  not_found: 'The code entered could not be found. Please check the code and try again.',
  expired: 'This invitation has expired. Please ask the subscriber to send you a new invitation.',
  accepted: 'This invitation has already been accepted.',
  revoked: 'This invitation is no longer active. Please contact the person who invited you.',
  invalid: 'Enter the invitation code from your email.',
};

const ACCESS_CODE_ERROR_MESSAGES: Record<string, string> = {
  not_found: 'The code entered could not be found. Please check the code and try again.',
  expired: 'This code has expired. Please request a new one.',
  redemption_limit: 'This code has already been used.',
  inactive: 'This code is no longer active. Please contact whoever provided it.',
  invalid: 'Enter the code from your email.',
};

const GENERIC_ERROR_MESSAGES: Record<string, string> = {
  not_found: 'The code entered could not be found. Please check the code and try again.',
  invalid: 'Enter the invitation code from your email.',
  rate_limited: 'Too many attempts. Please wait a few minutes and try again.',
};

function messageForReason(kind: 'invitation' | 'access_code' | null, reason: string): string {
  const messages = kind === 'invitation'
    ? INVITATION_ERROR_MESSAGES
    : kind === 'access_code'
      ? ACCESS_CODE_ERROR_MESSAGES
      : GENERIC_ERROR_MESSAGES;
  return (messages as Record<string, string>)[reason] || GENERIC_ERROR_MESSAGES.not_found;
}

export function RedeemInviteCode() {
  const route = useRoute<RouteProp<RootStackParamList, ScreenNames.REDEEM_INVITE_CODE>>();
  const tokenParam = route.params?.token;
  const attemptParam = route.params?.attempt;
  const checkKey = inviteCheckEffectKey(tokenParam, attemptParam);
  const isFocused = useIsFocused();
  const {
    goBack,
    canGoBack,
    navigateToWelcome,
    navigateToSignUp,
    navigateToSignIn,
    navigateToPermission,
    navigateToHome,
    navigateToTrialExpired,
  } = useAppNavigation();
  const { fontScale } = useWindowDimensions();
  const footerLabel = scaledFont(16, fontScale);
  const [code, setCode] = useState('');
  const [isChecking, setIsChecking] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [checkFailed, setCheckFailed] = useState(false);
  const checkFailedRef = useRef(false);
  const isFocusedRef = useRef(isFocused);
  const runIdRef = useRef(0);
  isFocusedRef.current = isFocused;

  const applyPresentation = (presentation: InviteCheckPresentation) => {
    if (presentation.incomingToken) {
      usePendingInviteStore.getState().setIncomingToken(presentation.incomingToken);
    } else {
      usePendingInviteStore.getState().clearIncomingToken();
    }
    setCode(presentation.code);
    setCheckFailed(presentation.checkFailed);
    checkFailedRef.current = presentation.checkFailed;
    if (presentation.checkFailed) {
      setErrorMessage(INVITE_CHECK_FAILED_MESSAGE);
      return;
    }
    setErrorMessage(
      presentation.errorReason
        ? messageForReason(presentation.errorKind, presentation.errorReason)
        : ''
    );
  };

  const runCheckRef = useRef<(token: string) => Promise<InviteCheckPresentation | null>>(
    async () => null
  );

  runCheckRef.current = async (token: string) => {
    const runId = ++runIdRef.current;
    setIsChecking(true);
    try {
      const outcome = await resolveInviteTokenWithRetry(token, {
        classifyCode: (value) => codeRedemptionService.classifyCode(value),
        getInvitationByToken: (value) => invitationService.getInvitationByToken(value),
        shouldAbort: () => runId !== runIdRef.current,
      });
      if (runId !== runIdRef.current || outcome.status === 'aborted') return null;
      if (outcome.status === 'thrown') {
        reportUnconfiguredCodeCheck(outcome.error);
      }
      const presentation = presentInviteCheck(token, outcome);
      applyPresentation(presentation);
      return presentation;
    } finally {
      if (runId === runIdRef.current) setIsChecking(false);
    }
  };

  useEffect(() => {
    const token = (tokenParam ?? usePendingInviteStore.getState().incomingToken ?? '').trim();
    if (!token) return undefined;
    void runCheckRef.current(token);
    return () => {
      runIdRef.current += 1;
    };
  }, [checkKey, tokenParam]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      const token = (tokenParam ?? usePendingInviteStore.getState().incomingToken ?? '').trim();
      if (!shouldRerunInviteCheck({
        appState: nextAppState,
        checkFailed: checkFailedRef.current,
        token,
        isFocused: isFocusedRef.current,
      })) {
        return;
      }
      void runCheckRef.current(token);
    });
    return () => subscription.remove();
  }, [tokenParam]);

  const leaveToAuth = (destination: 'sign-up' | 'sign-in') => {
    if (destination === 'sign-in') {
      navigateToSignIn();
      return;
    }
    navigateToSignUp();
  };

  const confirmIncomingCode = async (codeToConfirm: string = code) => {
    if (!codeToConfirm.trim()) {
      setErrorMessage(GENERIC_ERROR_MESSAGES.invalid);
      return;
    }
    const userId = useAuthStore.getState().user?.$id;
    if (!userId) {
      leaveToAuth('sign-up');
      return;
    }

    setErrorMessage('');
    setIsChecking(true);
    try {
      const result = await codeRedemptionService.redeemCode(codeToConfirm, userId);
      if (!result.ok) {
        setErrorMessage(messageForReason(result.kind, result.reason));
        return;
      }

      if (result.kind === 'invitation') {
        showSuccessNotification(
          "You've successfully joined their Nevermore support circle.",
          'Invitation Accepted'
        );
      } else {
        showSuccessNotification('Your access has been activated.', 'Access Granted');
      }
      await useSharedAccessStore.getState().refreshSharedAccess();
      await useAdminAccessStore.getState().refreshAdminAccess();
      usePendingInviteStore.getState().clearIncomingToken();

      if (!useOnboardingStore.getState().isOnboardingComplete) {
        navigateToPermission();
        return;
      }
      const subscription = useSubscriptionStore.getState();
      if (shouldShowPostOnboardingPaywallGate({
        isOnboardingComplete: true,
        isSubscribed: subscription.isSubscribed,
        isSharedAccessActive: useSharedAccessStore.getState().isSharedAccessActive,
        isAdminAccessActive: useAdminAccessStore.getState().isAdminAccessActive,
        entitlementChecked: subscription.entitlementChecked,
      })) {
        navigateToTrialExpired();
        return;
      }
      navigateToHome();
    } catch (error) {
      reportUnconfiguredCodeCheck(error);
      setErrorMessage(INVITE_CHECK_FAILED_MESSAGE);
    } finally {
      setIsChecking(false);
    }
  };

  const handleBack = () => {
    usePendingInviteStore.getState().clearIncomingToken();
    if (canGoBack()) {
      goBack();
      return;
    }
    navigateToWelcome();
  };

  // Shared by both "Continue" (new account) and "Sign In" (existing
  // account) — either way the code must be validated and stashed before
  // authentication happens, so it can be redeemed automatically afterward.
  const validateAndStoreCode = async (): Promise<boolean> => {
    if (!code.trim()) {
      setErrorMessage(GENERIC_ERROR_MESSAGES.invalid);
      return false;
    }

    setErrorMessage('');
    setIsChecking(true);
    try {
      const result = await codeRedemptionService.classifyCode(code);

      if (!result.ok) {
        const messages = result.kind === 'invitation'
          ? INVITATION_ERROR_MESSAGES
          : result.kind === 'access_code'
            ? ACCESS_CODE_ERROR_MESSAGES
            : GENERIC_ERROR_MESSAGES;
        setErrorMessage(messages[result.reason]);
        return false;
      }

      // Store the canonical code from the record, not the user's raw input,
      // so casing/whitespace differences can't cause a mismatch when
      // authStore redeems it after sign-up/sign-in.
      usePendingInviteStore.getState().setCode(result.code, result.kind);
      return true;
    } catch (error) {
      reportUnconfiguredCodeCheck(error);
      setErrorMessage(INVITE_CHECK_FAILED_MESSAGE);
      return false;
    } finally {
      setIsChecking(false);
    }
  };

  const handleContinue = async () => {
    const storedToken = (tokenParam ?? usePendingInviteStore.getState().incomingToken ?? '').trim();
    if (continueShouldRecheck(checkFailed, storedToken, code)) {
      const presentation = await runCheckRef.current(storedToken);
      if (!presentation || presentation.checkFailed || presentation.errorReason || !presentation.code) {
        return;
      }
      if (!useAuthStore.getState().isAuthenticated) {
        leaveToAuth('sign-up');
        return;
      }
      await confirmIncomingCode(presentation.code);
      return;
    }
    if (usePendingInviteStore.getState().incomingToken) {
      if (!useAuthStore.getState().isAuthenticated) {
        leaveToAuth('sign-up');
        return;
      }
      await confirmIncomingCode();
      return;
    }
    if (await validateAndStoreCode()) {
      navigateToSignUp();
    }
  };

  const handleSignIn = async () => {
    if (usePendingInviteStore.getState().incomingToken && !useAuthStore.getState().isAuthenticated) {
      leaveToAuth('sign-in');
      return;
    }
    if (await validateAndStoreCode()) {
      navigateToSignIn();
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      <ImageBackground
        source={require('../../assets/gradient.png')}
        style={styles.backgroundImage}
        resizeMode="cover"
      >
        <SafeAreaView style={styles.safeArea}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.keyboardAvoidingView}
          >
            <View style={styles.header}>
              <TouchableOpacity onPress={handleBack}>
                <ArrowLeftIcon />
              </TouchableOpacity>
              <Text style={styles.headerTitle}>Nevermore</Text>
              <View style={styles.headerSpacer} />
            </View>

            <ScrollView
              style={styles.content}
              contentContainerStyle={styles.contentContainer}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.title}>Enter Invitation Code</Text>
              <Text style={styles.description}>
                Enter the invitation code from your email. You'll create your
                account next, then join automatically.
              </Text>

              <Input
                testID="redeem-invite-code-input"
                label="Invitation Code"
                placeholder="NM-7X4K92"
                value={code}
                onChangeText={(value) => {
                  const next = value.toUpperCase();
                  setCode(next);
                  const token = (tokenParam ?? usePendingInviteStore.getState().incomingToken ?? '').trim();
                  if (checkFailedRef.current && !continueShouldRecheck(true, token, next)) {
                    setCheckFailed(false);
                    checkFailedRef.current = false;
                  }
                }}
                autoCapitalize="characters"
                autoCorrect={false}
                state={errorMessage ? 'error' : 'default'}
              />

              {errorMessage !== '' && (
                <View style={styles.errorContainer}>
                  <Text style={styles.errorText}>{errorMessage}</Text>
                </View>
              )}

              <View style={styles.signInContainer}>
                <Text allowFontScaling={false} style={[styles.signInText, footerLabel]}>
                  Already have an account?{' '}
                </Text>
                <TouchableOpacity
                  testID="redeem-invite-code-sign-in-link"
                  style={styles.signInLinkButton}
                  onPress={handleSignIn}
                  disabled={isChecking}
                >
                  <Text allowFontScaling={false} style={[styles.signInLink, footerLabel]}>
                    Sign In
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>

            <View style={styles.buttonContainer}>
              <Button
                testID="redeem-invite-code-continue-button"
                title={isChecking ? 'Checking...' : 'Continue'}
                onPress={handleContinue}
                variant="primary"
                size="medium"
                disabled={isChecking}
              />
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </ImageBackground>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  backgroundImage: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  safeArea: {
    flex: 1,
  },
  keyboardAvoidingView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  headerTitle: {
    fontSize: 18,
    color: '#ffffff',
    fontFamily: 'Roboto_700Bold',
  },
  headerSpacer: {
    width: 24,
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingTop: 40,
    paddingBottom: 20,
  },
  title: {
    fontSize: 32,
    color: '#ffffff',
    marginBottom: 16,
    fontFamily: 'Cinzel_400Regular',
  },
  description: {
    fontSize: 16,
    color: '#ffffff',
    marginBottom: 32,
    fontFamily: 'Roboto_400Regular',
    lineHeight: 24,
  },
  errorContainer: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
    borderRadius: 8,
    padding: 12,
    marginTop: 8,
    marginBottom: 16,
  },
  errorText: {
    fontSize: 14,
    color: '#ef4444',
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  signInContainer: {
    ...centeredWrappingRow,
    marginTop: 24,
  },
  signInText: {
    ...wrappingItem,
    fontSize: 16,
    color: '#ffffff',
    fontFamily: 'Roboto_400Regular',
  },
  signInLinkButton: {
    flexShrink: 0,
    maxWidth: '100%',
  },
  signInLink: {
    fontSize: 16,
    color: '#8b5cf6',
    fontFamily: 'Roboto_500Medium',
  },
  buttonContainer: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
});
