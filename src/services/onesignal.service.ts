import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { LogLevel, OneSignal } from 'react-native-onesignal';
import { ONESIGNAL_APP_ID } from '@env';
import {
  clientNotificationTypes,
  dailyPushTagValues,
  formatRegistrationLog,
  requestRemoteThenLocal,
  syncLocalPermissionAfterRemote,
  type RegistrationPhase,
} from './onesignal.registration';
import { readFirebaseTestLab } from './firebaseTestLabReader';
import { shouldSkipOneSignalForTestLab, type TestLabRead } from './firebaseTestLab';
import { internalTesterTag } from './onesignal.audience';

let initialized = false;
let testLabRead: TestLabRead | null = null;

const TEST_LAB_SKIP_MESSAGE =
  '[OneSignal] registration skipped: firebase test lab device. Local daily notifications still run.';

function skipOneSignalOnThisDevice(): boolean {
  if (Platform.OS !== 'android') return false;
  if (!testLabRead?.ready) {
    const next = readFirebaseTestLab();
    if (next.ready) testLabRead = next;
    if (shouldSkipOneSignalForTestLab(next)) {
      console.log(TEST_LAB_SKIP_MESSAGE);
      return true;
    }
    return false;
  }
  return shouldSkipOneSignalForTestLab(testLabRead);
}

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
  if (skipOneSignalOnThisDevice()) return;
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

export async function identifyOneSignalUser(
  appUserId: string,
  email?: string | null
): Promise<void> {
  if (skipOneSignalOnThisDevice()) return;
  if (!isOneSignalConfigured()) return;
  try {
    await initOneSignal();
    if (!initialized) return;
    OneSignal.login(appUserId);
    const tag = internalTesterTag(email);
    if (tag) {
      OneSignal.User.addTags(tag);
    }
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

async function readLocalNotificationGranted(): Promise<boolean> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted';
}

async function requestLocalNotificationPermission(): Promise<boolean> {
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

/**
 * "Yes, remind me" shows the OS permission dialog at most once.
 * OneSignal.Notifications.requestPermission is that dialog when the SDK is
 * ready. expo-notifications then only reads status. It requests only when
 * OneSignal never presented a dialog. A remote failure must not block local scheduling.
 * A OneSignal grant is enough for the Android channel and
 * the local daily schedule: both use the same OS permission, and the channel
 * is created later by the scheduler.
 * The opt-in screen calls this from "Yes, remind me" only.
 */
export async function requestPushPermission(): Promise<boolean> {
  let remotePromptPresented = false;
  let remoteGranted = false;

  return requestRemoteThenLocal({
    isWeb: Platform.OS === 'web',
    configured: isOneSignalConfigured(),
    requestRemote: async () => {
      await initOneSignal();
      if (!initialized) return;
      const granted = await OneSignal.Notifications.requestPermission(true);
      remotePromptPresented = true;
      remoteGranted = granted === true;
    },
    requestLocal: () =>
      syncLocalPermissionAfterRemote({
        remotePromptPresented,
        remoteGranted,
        readLocalGranted: readLocalNotificationGranted,
        requestLocal: requestLocalNotificationPermission,
      }),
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
