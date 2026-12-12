import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, StatusBar, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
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
import {
  OPT_IN_TYPE,
  optInCopyMaxHeight,
  optInHeaderHeight,
  optInScaledType,
} from './notificationOptInLayout';

const BODY_COPY =
  'Want one private daily reminder so Nevermore doesn\u2019t disappear into your phone?';
const SMALL_COPY = 'One reminder a day. No spam. No judgment.';

export function NotificationOptIn() {
  const navigation = useNavigation<any>();
  const { width, height, fontScale } = useWindowDimensions();
  const type = optInScaledType(fontScale);
  const insets = useSafeAreaInsets();
  const bg = useImage(require('../../assets/gradient.png'));
  const { completeOnboarding } = useOnboardingStore();
  const [isLoading, setIsLoading] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [measuredHeader, setMeasuredHeader] = useState<{ scale: number; height: number } | null>(
    null
  );
  // Drop the measured header when the font scale changes. The following
  // render uses the scaled estimate until onLayout reports the new height.
  if (measuredHeader !== null && measuredHeader.scale !== type.scale) {
    setMeasuredHeader(null);
  }
  const headerHeight = measuredHeader?.height ?? optInHeaderHeight(fontScale);
  const handleVideoError = useCallback(() => setVideoFailed(true), []);
  const handleVideoReady = useCallback(() => setVideoReady(true), []);
  const copyMaxHeight = optInCopyMaxHeight(height, insets.top + headerHeight);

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
      {videoFailed ? (
        <View pointerEvents="none" style={styles.fallbackFigure}>
          <RavenLoopAnimation />
        </View>
      ) : null}
      <SafeAreaView style={styles.safeArea} key={type.scale}>
        <View
          style={styles.header}
          onLayout={(event) => {
            const next = event.nativeEvent.layout.height;
            setMeasuredHeader((current) =>
              current !== null && current.scale === type.scale && current.height === next
                ? current
                : { scale: type.scale, height: next }
            );
          }}
        >
          <View style={styles.headerSpacer} />
          <Text
            allowFontScaling={false}
            style={[
              styles.headerTitle,
              {
                fontSize: type.headerSize,
                lineHeight: type.headerLineHeight,
                letterSpacing: type.headerLetterSpacing,
              },
            ]}
          >
            NEVERMORE
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={[styles.copyScroll, { maxHeight: copyMaxHeight }]}
          contentContainerStyle={styles.copy}
          bounces={false}
          showsVerticalScrollIndicator={false}
        >
          <Text
            allowFontScaling={false}
            style={[styles.title, { fontSize: type.titleSize, lineHeight: type.titleLineHeight }]}
          >
            {'A LITTLE NUDGE,\nNOT A LECTURE'}
          </Text>
          <Text
            allowFontScaling={false}
            style={[styles.body, { fontSize: type.bodySize, lineHeight: type.bodyLineHeight }]}
          >
            {BODY_COPY}
          </Text>
          <Text
            allowFontScaling={false}
            style={[
              styles.smallLine,
              { fontSize: type.smallSize, lineHeight: type.smallLineHeight },
            ]}
          >
            {SMALL_COPY}
          </Text>
        </ScrollView>

        <View style={styles.spacer} />

        <View style={styles.buttonContainer}>
          <Button
            title={isLoading ? 'One moment...' : 'Yes, remind me'}
            onPress={handleEnableNotifications}
            variant="primary"
            size="medium"
            disabled={isLoading}
            style={styles.remindButton}
            textStyle={styles.remindLabel}
          />
          <Pressable
            onPress={handleNotNow}
            disabled={isLoading}
            accessibilityRole="button"
            style={[styles.notNow, isLoading ? styles.notNowDisabled : null]}
          >
            <Text
              allowFontScaling={false}
              style={[
                styles.notNowText,
                { fontSize: type.notNowSize, lineHeight: type.notNowLineHeight },
              ]}
            >
              Not now
            </Text>
          </Pressable>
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
    paddingHorizontal: OPT_IN_TYPE.horizontalPadding,
    paddingVertical: OPT_IN_TYPE.headerPaddingVertical,
  },
  headerTitle: {
    flexGrow: 1,
    flexShrink: 1,
    color: '#ffffff',
    fontFamily: 'Cinzel_400Regular',
    textAlign: 'center',
  },
  headerSpacer: {
    width: 24,
    height: 24,
  },
  copyScroll: {
    flexGrow: 0,
  },
  copy: {
    paddingHorizontal: OPT_IN_TYPE.horizontalPadding,
    paddingTop: OPT_IN_TYPE.copyMarginTop,
  },
  // White body copy on the loop's sky, measured on six frames of
  // raven-push-loop.mp4, stays about 10:1 through 44% of the frame.
  // The moon is the bright disc below that line, so the copy has no scrim.
  title: {
    color: '#ffffff',
    marginBottom: OPT_IN_TYPE.titleBodyGap,
    fontFamily: 'Cinzel_600SemiBold',
    textAlign: 'center',
  },
  body: {
    color: '#ffffff',
    marginBottom: OPT_IN_TYPE.bodySmallGap,
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  smallLine: {
    color: '#ffffff',
    fontFamily: 'Roboto_400Regular',
    textAlign: 'center',
  },
  spacer: {
    flex: 1,
  },
  fallbackFigure: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  buttonContainer: {
    paddingHorizontal: OPT_IN_TYPE.horizontalPadding,
    paddingBottom: 12,
    gap: 4,
  },
  remindButton: {
    width: '100%',
  },
  remindLabel: {
    flexGrow: 1,
    flexShrink: 1,
  },
  notNow: {
    width: '100%',
    alignItems: 'stretch',
    justifyContent: 'center',
    paddingVertical: 12,
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  notNowText: {
    color: '#8B5CF6',
    fontFamily: 'Roboto_500Medium',
    textAlign: 'center',
  },
  notNowDisabled: {
    opacity: 0.5,
  },
});
