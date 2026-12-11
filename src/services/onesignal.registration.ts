export type RegistrationPhase = 'launch' | 'opt-in' | 'subscription';

export type RegistrationLogFields = {
  phase: RegistrationPhase;
  platform: string;
  configured: boolean;
  initialized: boolean;
  permissionGranted: boolean | null;
  optedIn: boolean | null;
  hasSubscriptionId: boolean | null;
  hasToken: boolean | null;
  notification_types: number | null;
  remoteFailed: boolean;
};

/**
 * Client-known OneSignal `notification_types`.
 * react-native-onesignal 5.5.17 only exposes permission, optedIn, and whether
 * an id or token exists. Server statuses such as -6 and -32 stay null.
 * 0: notification permission is not granted (dashboard: Permission Not Granted).
 * -2: the user opted out.
 * 1: permission is granted, the subscription is opted in, and a push token exists.
 */
export function clientNotificationTypes(input: {
  permissionGranted: boolean;
  optedIn: boolean;
  hasToken: boolean;
}): number | null {
  if (!input.permissionGranted) return 0;
  if (!input.optedIn) return -2;
  if (input.hasToken) return 1;
  return null;
}

export function dailyPushTagValues(
  nextMessageDay: number,
  active: boolean
): { daily_push_active: '1' | '0'; daily_push_next_day: string } {
  return {
    daily_push_active: active ? '1' : '0',
    daily_push_next_day: String(nextMessageDay),
  };
}

/**
 * One line for logcat. Callers pass booleans, never the App ID, subscription id, or push token.
 */
export function formatRegistrationLog(fields: RegistrationLogFields): string {
  const types = fields.notification_types === null ? 'unknown' : String(fields.notification_types);
  return [
    '[OneSignal] registration',
    `phase=${fields.phase}`,
    `platform=${fields.platform}`,
    `configured=${fields.configured}`,
    `initialized=${fields.initialized}`,
    `permissionGranted=${String(fields.permissionGranted)}`,
    `optedIn=${String(fields.optedIn)}`,
    `hasSubscriptionId=${String(fields.hasSubscriptionId)}`,
    `hasToken=${String(fields.hasToken)}`,
    `notification_types=${types}`,
    'notification_types_source=client',
    `remoteFailed=${fields.remoteFailed}`,
  ].join(' ');
}

/**
 * Remote registration is best-effort. The local permission request always runs
 * after it, including when OneSignal is missing or throws.
 */
export async function requestRemoteThenLocal(input: {
  isWeb: boolean;
  configured: boolean;
  requestRemote: () => Promise<void>;
  requestLocal: () => Promise<boolean>;
  onMissingAppId: () => void;
  onRemoteFailed: () => void;
  onLocalFailed: () => void;
  onAfterRemote: (remoteFailed: boolean) => void;
}): Promise<boolean> {
  if (input.isWeb) return false;

  let remoteFailed = false;
  if (input.configured) {
    try {
      await input.requestRemote();
    } catch {
      remoteFailed = true;
      input.onRemoteFailed();
    }
  } else {
    input.onMissingAppId();
  }

  try {
    input.onAfterRemote(remoteFailed);
  } catch {
    // A log failure must not skip the local prompt.
  }

  try {
    return await input.requestLocal();
  } catch {
    input.onLocalFailed();
    return false;
  }
}
