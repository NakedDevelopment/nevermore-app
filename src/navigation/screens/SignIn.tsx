import React, { useState } from 'react';
import {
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
import { SafeAreaView } from 'react-native-safe-area-context';
import CheckIcon from '../../assets/icons/check';
import ArrowLeftIcon from '../../assets/icons/arrow-left';
import { Button } from '../../components/Button';
import { Input } from '../../components/Input';
import { PasswordInput } from '../../components/PasswordInput';
import { useSignIn } from '../../hooks/useSignIn';
import { useAppNavigation } from '../../hooks/useAppNavigation';
import { useSharedAccessStore } from '../../store/sharedAccessStore';
import { useSubscriptionStore } from '../../store/subscriptionStore';
import { useOnboardingStore } from '../../store/onboardingStore';
import { useAdminAccessStore } from '../../store/adminAccessStore';
import { shouldShowPostOnboardingPaywallGate } from '../../utils/subscriptionAccess';
import { scaledFont, spaceBetweenWrappingRow, wrappingItem } from '../maxFontLayout';

export function SignIn() {
  const { goBack, navigateToHome, navigateToTrialExpired, navigateToForgotPassword, navigateToSignUp } = useAppNavigation();
  const { isLoading, handleSignIn: signInUser } = useSignIn();
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const { fontScale } = useWindowDimensions();
  const optionLabel = scaledFont(16, fontScale);
  
  const handleSignIn = async () => {
    setErrorMessage('');
    await signInUser(
      {
        email,
        password,
        rememberMe,
      },
      {
        onSuccess: () => {
          const subscription = useSubscriptionStore.getState();
          const isSharedAccessActive = useSharedAccessStore.getState().isSharedAccessActive;
          const isAdminAccessActive = useAdminAccessStore.getState().isAdminAccessActive;
          const isOnboardingComplete = useOnboardingStore.getState().isOnboardingComplete;
          if (
            shouldShowPostOnboardingPaywallGate({
              isOnboardingComplete,
              isSubscribed: subscription.isSubscribed,
              isSharedAccessActive,
              isAdminAccessActive,
              entitlementChecked: subscription.entitlementChecked,
            })
          ) {
            navigateToTrialExpired();
            return;
          }
          navigateToHome();
        },
        onError: (error) => {
          setErrorMessage(error.message || 'Invalid email or password. Please try again.');
        },
      }
    );
  };

  const handleForgotPassword = () => {
    navigateToForgotPassword();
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
                <TouchableOpacity onPress={goBack}>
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
              <Text style={styles.title}>Sign In</Text>

              <Input
                label="Email"
                placeholder="Enter Email"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="username"
                autoComplete="email"
                testID="signin-email-input"
              />

              <PasswordInput
                label="Password"
                placeholder="Enter password"
                value={password}
                onChangeText={setPassword}
                showPassword={showPassword}
                onTogglePassword={() => setShowPassword(!showPassword)}
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="password"
                testID="signin-password-input"
              />

              <View style={styles.optionsContainer}>
                <TouchableOpacity
                  style={styles.rememberMeContainer}
                  onPress={() => setRememberMe(!rememberMe)}
                  activeOpacity={1}
                >
                  <View style={[styles.checkbox, rememberMe && styles.checkboxChecked]}>
                    <CheckIcon color="#ffffff" opacity={rememberMe ? 1 : 0} />
                  </View>
                  <Text allowFontScaling={false} style={[styles.rememberMeText, optionLabel]}>
                    Remember me
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.forgotPasswordButton} onPress={handleForgotPassword}>
                  <Text allowFontScaling={false} style={[styles.forgotPasswordText, optionLabel]}>
                    Forgot Password?
                  </Text>
                </TouchableOpacity>
              </View>

              {errorMessage !== '' && (
                <View style={styles.errorContainer}>
                  <Text style={styles.errorText}>{errorMessage}</Text>
                </View>
              )}
            </ScrollView>

            <View style={styles.buttonContainer}>
              <Button
                title={isLoading ? "Signing In..." : "Sign In"}
                onPress={handleSignIn}
                variant="primary"
                size="medium"
                disabled={isLoading}
                testID="signin-submit-button"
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
  buttonContainer: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  title: {
    fontSize: 32,
    color: '#ffffff',
    marginBottom: 40,
    fontFamily: 'Cinzel_400Regular',
  },
  optionsContainer: {
    ...spaceBetweenWrappingRow,
    marginBottom: 32,
  },
  rememberMeContainer: {
    ...wrappingItem,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  checkbox: {
    flexShrink: 0,
    width: 24,
    height: 24,
    borderWidth: 1.5,
    borderColor: '#ffffff',
    borderRadius: 8,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#8b5cf6',
    borderColor: '#8b5cf6',
  },
  rememberMeText: {
    flexShrink: 1,
    fontSize: 16,
    color: '#ffffff',
    fontFamily: 'Roboto_400Regular',
  },
  forgotPasswordButton: {
    ...wrappingItem,
    flexShrink: 0,
    marginLeft: 'auto',
  },
  forgotPasswordText: {
    flexShrink: 1,
    fontSize: 16,
    color: '#8b5cf6',
    fontFamily: 'Roboto_500Medium',
  },
  errorContainer: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.3)',
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    fontSize: 14,
    color: '#ef4444',
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  signUpContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  signUpText: {
    fontSize: 16,
    color: '#ffffff',
    fontFamily: 'Roboto_400Regular',
  },
  signUpLink: {
    fontSize: 16,
    color: '#8b5cf6',
    fontFamily: 'Roboto_500Medium',
  },
});
