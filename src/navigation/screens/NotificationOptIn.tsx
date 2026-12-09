import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, StatusBar, Dimensions } from 'react-native';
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
  const width = Dimensions.get('window').width;
  const height = Dimensions.get('window').height;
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

        <View style={styles.content}>
          {videoFailed ? <RavenLoopAnimation /> : null}
          <View style={videoFailed ? undefined : styles.copyScrim}>
            <Text style={styles.title}>STAY CONNECTED</Text>
            <Text style={styles.description}>
              One short message a day from Nevermore, delivered at the same local time. Forty messages, in
              order—then they stop. Tap to open the app any time.
            </Text>
          </View>
        </View>

        <View style={styles.buttonContainer}>
          <Button
            title={isLoading ? 'One moment...' : 'Turn on notifications'}
            onPress={handleEnableNotifications}
            variant="primary"
            size="medium"
            disabled={isLoading}
          />
          <Button
            title="Not now"
            onPress={handleNotNow}
            variant="secondary"
            size="medium"
            disabled={isLoading}
          />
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
  content: {
    flex: 1,
    paddingHorizontal: 20,
    justifyContent: 'center',
  },
  // The moon in the loop sits under the centered copy and drops white text to
  // about 2.6:1. A 62% black scrim brings that worst case above 5:1.
  copyScrim: {
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
    borderRadius: 12,
    paddingVertical: 18,
    paddingHorizontal: 12,
  },
  title: {
    fontSize: 24,
    color: '#ffffff',
    marginBottom: 16,
    fontFamily: 'Cinzel_400Regular',
    textAlign: 'center',
  },
  description: {
    fontSize: 16,
    color: '#ffffff',
    lineHeight: 24,
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  buttonContainer: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    gap: 12,
  },
});