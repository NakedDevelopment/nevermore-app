import * as Notifications from 'expo-notifications';
import { usePushNotificationStore } from '../store/pushNotificationStore';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

let schedulingChain: Promise<void> = Promise.resolve();

function withSchedulingLock<T>(work: () => Promise<T>): Promise<T> {
  const next = schedulingChain.then(work, work);
  schedulingChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function cancelScheduledDailyPushesUnlocked(): Promise<void> {
  const { scheduledNotificationIds } = usePushNotificationStore.getState();
  await Promise.all(
    scheduledNotificationIds.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => {}))
  );
  // OneSignal owns the 40-day journey. Drop every local notification this
  // install queued, including ids that were not rehydrated yet.
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    // Per-id cancellation already ran. A platform failure must not abort startup or sign-out.
  }
  usePushNotificationStore.getState().setScheduledNotificationIds([]);
}

export async function cancelScheduledDailyPushes(): Promise<void> {
  return withSchedulingLock(cancelScheduledDailyPushesUnlocked);
}

/**
 * Launch, sign-in, and "Yes, remind me" call this. It does not register
 * local notifications. It cancels any previously queued ones and clears
 * stored ids for the current signed-in or signed-out store.
 */
export async function syncDailyPushScheduleFromState(): Promise<void> {
  return withSchedulingLock(cancelScheduledDailyPushesUnlocked);
}
