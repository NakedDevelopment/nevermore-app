import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, StatusBar, TouchableOpacity, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Canvas, Image as SkiaImage, useImage } from '@shopify/react-native-skia';
import { Button } from '../../components/Button';
import { RavenLoopAnimation } from '../../components/RavenLoopAnimation';
import { RavenLoopVideo, RavenLoopVideoBoundary } from '../../components/RavenLoopVideo';
import { ScreenNames } from '../../constants/ScreenNames';
import { useOnboardingStore } from '../../store/onboardingStore';
import { usePushNotificationStore } from '../../store/pushNotificationStore';
import { requestPushPermission, setDailyPushTags } from '../../services/onesignal.service';
import {
  cancelScheduledDailyPushes,
  syncDailyPushScheduleFromState,
} from '../../services/dailyPushScheduler.service';
import { DAILY_PUSH_DELIVERY_TIME } from '../../utils/dailyPushSchedule';
import { finishNotificationPrompt } from '../../utils/notificationOptInFlow';

export function NotificationOptIn() {
  const navigation = useNavigation<any>();
  const { width, height } = useWindowDimensions();
  const compact = height < 700;
  const bg = useImage(require('../../assets/gradient.png'));
  const { completeOnboarding } = useOnboardingStore();
  const [isLoading, setIsLoading] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const handleVideoError = useCallback(() => setVideoFailed(true), []);
  const handleVideoReady = useCallback(() => setVideoReady(true), []);

  const finishToHome = useCallback(() => {
    completeOnboarding();
    navigation.reset({
      index: 0,
      routes: [{ name: ScreenNames.HOME_TABS }],
    });
  }, [completeOnboarding, navigation]);

  const markPromptFinished = (enabled: boolean) => {
    const optedInAt = new Date();
    usePushNotificationStore.getState().setOptInScreenCompleted(true);
    usePushNotificationStore.getState().recordOptIn(
      optedInAt.toISOString(),
      DAILY_PUSH_DELIVERY_TIME.hour,
      DAILY_PUSH_DELIVERY_TIME.minute
    );
    usePushNotificationStore.getState().setNotificationsEnabled(enabled);
    setDailyPushTags(1, enabled);
  };

  const handleEnableNotifications = async () => {
    setIsLoading(true);
    try {
      await finishNotificationPrompt({
        requestPermission: requestPushPermission,
        onAllowed: async () => {
          markPromptFinished(true);
          await syncDailyPushScheduleFromState();
        },
        onDeclined: async () => {
          markPromptFinished(false);
          await cancelScheduledDailyPushes();
        },
      });
    } finally {
      setIsLoading(false);
      finishToHome();
    }
  };

  const handleNotNow = async () => {
    setIsLoading(true);
    try {
      usePushNotificationStore.getState().setOptInScreenCompleted(true);
      usePushNotificationStore.getState().setNotificationsEnabled(false);
      setDailyPushTags(1, false);
      await cancelScheduledDailyPushes();
    } catch {
      // Not now still leaves. Nothing new is scheduled.
    } finally {
      setIsLoading(false);
      finishToHome();
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#000000" />
      {videoReady && !videoFailed ? null : (
        <Canvas style={styles.canvas}>
          <SkiaImage image={bg} x={0} y={0} width={width} height={height} fit="cover" />
        </Canvas>
      )}
      {videoFailed ? null : (
        <RavenLoopVideoBoundary onError={handleVideoError}>
          <RavenLoopVideo onError={handleVideoError} onReady={handleVideoReady} />
        </RavenLoopVideoBoundary>
      )}
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.header}>
          <View style={styles.headerSpacer} />
          <Text style={styles.headerTitle}>Nevermore</Text>
          <View style={styles.headerSpacer} />
        </View>

        <View style={styles.copy}>
          <Text style={[styles.title, compact && styles.titleCompact]} maxFontSizeMultiplier={1.2}>
            A LITTLE NUDGE,{'\n'}NOT A LECTURE
          </Text>
          <Text style={[styles.body, compact && styles.bodyCompact]} maxFontSizeMultiplier={1.2}>
            Want one private daily reminder so Nevermore doesn't disappear into your phone?
          </Text>
          <Text style={styles.subline} maxFontSizeMultiplier={1.2}>
            One reminder a day. No spam. No judgment.
          </Text>
        </View>

        <View style={styles.flexFill} pointerEvents="none">
          {videoFailed ? <RavenLoopAnimation /> : null}
        </View>

        <View style={styles.buttonContainer}>
          <Button
            title={isLoading ? 'One moment...' : 'Yes, remind me'}
            onPress={handleEnableNotifications}
            variant="primary"
            size="medium"
            disabled={isLoading}
          />
          <TouchableOpacity
            onPress={handleNotNow}
            disabled={isLoading}
            accessibilityRole="button"
            style={styles.notNowButton}
          >
            <Text style={[styles.notNowText, isLoading && styles.notNowDisabled]}>Not now</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  canvas: {
    ...StyleSheet.absoluteFillObject,
  },
  safeArea: {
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
    fontFamily: 'Cinzel_600SemiBold',
  },
  headerSpacer: {
    width: 24,
    height: 24,
  },
  // Copy stays in the upper sky. The raven body in the loop starts near the
  // vertical midpoint, so this block is top-aligned and never centered over it.
  copy: {
    paddingHorizontal: 24,
    paddingTop: 4,
  },
  title: {
    fontSize: 26,
    lineHeight: 32,
    color: '#ffffff',
    marginBottom: 12,
    fontFamily: 'Cinzel_400Regular',
    textAlign: 'center',
  },
  titleCompact: {
    fontSize: 22,
    lineHeight: 28,
    marginBottom: 8,
  },
  body: {
    fontSize: 16,
    color: '#ffffff',
    lineHeight: 24,
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  bodyCompact: {
    fontSize: 15,
    lineHeight: 21,
  },
  subline: {
    marginTop: 10,
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(255, 255, 255, 0.72)',
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  flexFill: {
    flex: 1,
    justifyContent: 'center',
  },
  buttonContainer: {
    paddingHorizontal: 20,
    paddingBottom: 12,
    gap: 4,
  },
  notNowButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingVertical: 8,
  },
  notNowText: {
    color: '#8b5cf6',
    fontSize: 16,
    fontFamily: 'Roboto_500Medium',
    textAlign: 'center',
  },
  notNowDisabled: {
    opacity: 0.6,
  },
});