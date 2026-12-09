import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, StatusBar, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Button } from '../../components/Button';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import SignOutIcon from '../../assets/icons/sign-out';
import { ScreenNames } from '../../constants/ScreenNames';
import { useAuthStore } from '../../store/authStore';
import { useSubscriptionStore } from '../../store/subscriptionStore';

export function TrialExpired() {
  const navigation = useNavigation<any>();
  const { signOut } = useAuthStore();
  const {
    restorePurchases,
    getRestorePurchaseStatus,
    presentPaywall,
    isLoading,
    isSubscribed,
    entitlementChecked,
    error,
  } = useSubscriptionStore();
  const [showSignOutConfirmation, setShowSignOutConfirmation] = useState(false);
  const didAutoPresent = useRef(false);

  const openRevenueCatPaywall = useCallback(async () => {
    const success = await presentPaywall();
    if (!success) return;
    navigation.reset({
      index: 0,
      routes: [{ name: ScreenNames.HOME_TABS }],
    });
  }, [navigation, presentPaywall]);

  useEffect(() => {
    if (!entitlementChecked || isSubscribed) return;
    if (didAutoPresent.current) return;
    didAutoPresent.current = true;
    void openRevenueCatPaywall();
  }, [entitlementChecked, isSubscribed, openRevenueCatPaywall]);

  const handleRestore = useCallback(async () => {
    try {
      const success = await restorePurchases();
      if (success) {
        navigation.reset({
          index: 0,
          routes: [{ name: ScreenNames.HOME_TABS }],
        });
      } else {
        const restoreStatus = await getRestorePurchaseStatus();
        if (restoreStatus === 'previous-expired') {
          Alert.alert(
            'Subscription Not Active',
            'We found a previous subscription for this store account, but it is no longer active. Subscribe again to continue.'
          );
        } else {
          Alert.alert(
            'No Previous Subscription Found',
            'We could not find a previous subscription for this store account. Choose Subscribe to start access.'
          );
        }
      }
    } catch (e) {
      Alert.alert('Restore failed', e instanceof Error ? e.message : 'Please try again.');
    }
  }, [navigation, restorePurchases, getRestorePurchaseStatus]);

  const handleSignOutPress = useCallback(() => {
    setShowSignOutConfirmation(true);
  }, []);

  const handleConfirmSignOut = useCallback(async () => {
    try {
      setShowSignOutConfirmation(false);
      await signOut();
      navigation.reset({
        index: 0,
        routes: [{ name: ScreenNames.WELCOME }],
      });
    } catch (error) {
      Alert.alert('Error', 'Failed to sign out. Please try again.');
    }
  }, [navigation, signOut]);

  if (!entitlementChecked || isSubscribed) {
    return (
      <View style={styles.container}>
        <StatusBar barStyle="light-content" backgroundColor="#000000" />
        <ActivityIndicator color="#8B5CF6" style={styles.loadingIndicator} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.content}>
          <Text style={styles.title}>TRIAL ENDED</Text>
          <Text style={styles.description}>
            Your 3-day free trial has ended. Subscribe to continue.
          </Text>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </View>

        <View style={styles.buttonContainer}>
          <Button
            title={isLoading ? 'Processing...' : 'Subscribe'}
            onPress={openRevenueCatPaywall}
            variant="primary"
            size="medium"
            disabled={isLoading}
          />
          <TouchableOpacity
            style={styles.linkButton}
            onPress={handleRestore}
            disabled={isLoading}
          >
            <Text style={styles.linkButtonText}>Restore Purchase</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.signOutButton}
            onPress={handleSignOutPress}
            disabled={isLoading}
            activeOpacity={0.7}
          >
            <SignOutIcon color="#EF4444" width={18} height={18} />
            <Text style={styles.signOutButtonText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      <ConfirmationModal
        visible={showSignOutConfirmation}
        title="Sign Out"
        description="Are you sure you want to sign out?"
        cancelText="Cancel"
        confirmText="Sign Out"
        onCancel={() => setShowSignOutConfirmation(false)}
        onConfirm={handleConfirmSignOut}
        confirmButtonColor="#EF4444"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  safeArea: {
    flex: 1,
  },
  loadingIndicator: {
    flex: 1,
    alignSelf: 'center',
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  title: {
    fontSize: 28,
    color: '#ffffff',
    marginBottom: 16,
    fontFamily: 'Cinzel_600SemiBold',
    textAlign: 'center',
  },
  description: {
    fontSize: 16,
    color: '#ffffff',
    lineHeight: 24,
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  errorText: {
    fontSize: 14,
    color: '#ff6b6b',
    marginTop: 16,
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  buttonContainer: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    gap: 12,
  },
  linkButton: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  linkButtonText: {
    color: '#8B5CF6',
    fontSize: 14,
    fontFamily: 'Roboto_500Medium',
  },
  signOutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  signOutButtonText: {
    color: '#EF4444',
    fontSize: 16,
    fontFamily: 'Roboto_500Medium',
  },
});
