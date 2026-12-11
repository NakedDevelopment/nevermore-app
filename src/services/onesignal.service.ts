import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { LogLevel, OneSignal } from 'react-native-onesignal';
import { ONESIGNAL_APP_ID } from '@env';
import {
  clientNotificationTypes,
  dailyPushTagValues,
  formatRegistrationLog,
  requestRemoteThenLocal,
  type RegistrationPhase,
} from './onesignal.registration';

let initialized = false;

const MISSING_ONESIGNAL_APP_ID_MESSAGE =
  '[OneSignal] ONESIGNAL_APP_ID is not set. OneSignal will not initialize; local daily notifications still work via expo-notifications.';

const REMOTE_PUSH_DEFERRED_MESSAGE =
  '[OneSignal] Remote push registration is unavailable (APNs/FCM may not be active). Local 18:30 daily notifications are unaffected.';

function getOneSignalAppId(): string {
  return ONESIGNAL_APP_ID || '';
}

export function isOneSignalConfigured(): boolean {
  if (Platform.OS === 'web') return false;
  return Boolean(getOneSignalAppId());
}

function logRegistrationSnapshot(
  phase: RegistrationPhase,
  remoteFailed: boolean,
  live: {
    permissionGranted: boolean | null;
    optedIn: boolean | null;
    hasSubscriptionId: boolean | null;
    hasToken: boolean | null;
  }
): void {
  const notification_types =
    live.permissionGranted === null || live.optedIn === null || live.hasToken === null
      ? null
      : clientNotificationTypes({
          permissionGranted: live.permissionGranted,
          optedIn: live.optedIn,
          hasToken: live.hasToken,
        });
  console.log(
    formatRegistrationLog({
      phase,
      platform: Platform.OS,
      configured: isOneSignalConfigured(),
      initialized,
      permissionGranted: live.permissionGranted,
      optedIn: live.optedIn,
      hasSubscriptionId: live.hasSubscriptionId,
      hasToken: live.hasToken,
      notification_types,
      remoteFailed,
    })
  );
}

async function logLiveRegistration(phase: RegistrationPhase, remoteFailed: boolean): Promise<void> {
  if (Platform.OS === 'web') return;
  if (!initialized) {
    logRegistrationSnapshot(phase, remoteFailed, {
      permissionGranted: null,
      optedIn: null,
      hasSubscriptionId: null,
      hasToken: null,
    });
    return;
  }

  try {
    const [permissionGranted, optedIn, token, subscriptionId] = await Promise.all([
      OneSignal.Notifications.getPermissionAsync(),
      OneSignal.User.pushSubscription.getOptedInAsync(),
      OneSignal.User.pushSubscription.getTokenAsync(),
      OneSignal.User.pushSubscription.getIdAsync(),
    ]);
    logRegistrationSnapshot(phase, remoteFailed, {
      permissionGranted,
      optedIn,
      hasSubscriptionId: Boolean(subscriptionId),
      hasToken: Boolean(token),
    });
  } catch {
    logRegistrationSnapshot(phase, true, {
      permissionGranted: null,
      optedIn: null,
      hasSubscriptionId: null,
      hasToken: null,
    });
  }
}

/**
 * OneSignal.initialize registers a subscription and does not show the OS prompt.
 * A never-prompted install can appear in OneSignal as Permission Not Granted
 * (client notification_types 0). That clears after "Yes, remind me" and Allow:
 * requestPushPermission calls OneSignal.Notifications.requestPermission, and the
 * same subscription updates on the next SDK sync. No reinstall is required.
 */
export async function initOneSignal(): Promise<void> {
  if (Platform.OS === 'web') return;
  const appId = getOneSignalAppId();
  if (!appId) {
    console.warn(MISSING_ONESIGNAL_APP_ID_MESSAGE);
    await logLiveRegistration('launch', false);
    return;
  }
  if (initialized) return;

  try {
    OneSignal.Debug.setLogLevel(__DEV__ ? LogLevel.Verbose : LogLevel.Warn);
    OneSignal.initialize(appId);
    initialized = true;
    OneSignal.User.pushSubscription.addEventListener('change', () => {
      void logLiveRegistration('subscription', false);
    });
  } catch {
    console.warn(REMOTE_PUSH_DEFERRED_MESSAGE);
    await logLiveRegistration('launch', true);
    return;
  }

  await logLiveRegistration('launch', false);
}

export async function identifyOneSignalUser(appUserId: string): Promise<void> {
  if (!isOneSignalConfigured()) return;
  try {
    await initOneSignal();
    if (!initialized) return;
    OneSignal.login(appUserId);
  } catch {
    console.warn(REMOTE_PUSH_DEFERRED_MESSAGE);
  }
}

export async function logoutOneSignal(): Promise<void> {
  if (!initialized) return;
  try {
    OneSignal.logout();
  } catch {
    console.warn(REMOTE_PUSH_DEFERRED_MESSAGE);
  }
}

async function requestLocalNotificationPermission(): Promise<boolean> {
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') return true;
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

/**
 * OS permission for the 40-day local sequence always goes through expo-notifications.
 * OneSignal remote registration is best-effort and must not block local scheduling.
 * The OS prompt and OneSignal.Notifications.requestPermission run only from here,
 * which the opt-in screen calls from "Yes, remind me".
 */
export async function requestPushPermission(): Promise<boolean> {
  return requestRemoteThenLocal({
    isWeb: Platform.OS === 'web',
    configured: isOneSignalConfigured(),
    requestRemote: async () => {
      await initOneSignal();
      if (initialized) {
        await OneSignal.Notifications.requestPermission(true);
      }
    },
    requestLocal: requestLocalNotificationPermission,
    onMissingAppId: () => console.warn(MISSING_ONESIGNAL_APP_ID_MESSAGE),
    onRemoteFailed: () => console.warn(REMOTE_PUSH_DEFERRED_MESSAGE),
    onLocalFailed: () => console.warn('[Nevermore] Local notification permission request failed.'),
    onAfterRemote: (remoteFailed) => {
      void logLiveRegistration('opt-in', remoteFailed);
    },
  });
}

export function setDailyPushTags(nextMessageDay: number, active: boolean): void {
  if (!isOneSignalConfigured() || !initialized) return;
  try {
    OneSignal.User.addTags(dailyPushTagValues(nextMessageDay, active));
  } catch {
    console.warn(REMOTE_PUSH_DEFERRED_MESSAGE);
  }
}
