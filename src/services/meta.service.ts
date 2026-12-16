import { Platform } from 'react-native';
import { EXPO_PUBLIC_META_APP_ID, EXPO_PUBLIC_META_CLIENT_TOKEN } from '@env';
import { isMetaConfigured, metaPurchaseEventName, META_STANDARD_EVENTS } from './metaEvents';
import { REGISTRATION_METHODS, type RegistrationMethod } from './registrationEvent';

type FacebookSdk = typeof import('react-native-fbsdk-next');
type TrackingTransparency = typeof import('expo-tracking-transparency');

export type MetaPurchaseEventInput = {
  periodType?: string | null;
  price?: number;
  currency?: string;
  productId?: string;
};

function credential(fromProcess: string | undefined, fromDotenv: string | undefined): string {
  return (fromProcess || fromDotenv || '').trim();
}

export function getMetaCredentials(): { appId: string; clientToken: string } {
  return {
    appId: credential(process.env.EXPO_PUBLIC_META_APP_ID, EXPO_PUBLIC_META_APP_ID),
    clientToken: credential(process.env.EXPO_PUBLIC_META_CLIENT_TOKEN, EXPO_PUBLIC_META_CLIENT_TOKEN),
  };
}

export function isMetaSdkConfigured(): boolean {
  const { appId, clientToken } = getMetaCredentials();
  return Platform.OS !== 'web' && isMetaConfigured(appId, clientToken);
}

function loadSdk(): FacebookSdk | null {
  if (!isMetaSdkConfigured()) return null;
  return require('react-native-fbsdk-next') as FacebookSdk;
}

function loadTracking(): TrackingTransparency | null {
  if (Platform.OS !== 'ios' || !isMetaSdkConfigured()) return null;
  return require('expo-tracking-transparency') as TrackingTransparency;
}

function eventName(sdk: FacebookSdk, key: 'CompletedRegistration' | 'StartTrial' | 'Subscribe', fallback: string): string {
  return sdk.AppEventsLogger.AppEvents?.[key] || fallback;
}

function paramName(sdk: FacebookSdk, key: 'RegistrationMethod' | 'Currency' | 'ContentID', fallback: string): string {
  return sdk.AppEventsLogger.AppEventParams?.[key] || fallback;
}

let initPromise: Promise<void> | null = null;

async function applyKnownTrackingPreference(sdk: FacebookSdk): Promise<void> {
  const tracking = loadTracking();
  if (!tracking) return;
  const { status } = await tracking.getTrackingPermissionsAsync();
  if (status === 'undetermined') return;
  await sdk.Settings.setAdvertiserTrackingEnabled(status === 'granted');
}

async function initialize(): Promise<void> {
  const sdk = loadSdk();
  if (!sdk) return;
  const { appId, clientToken } = getMetaCredentials();
  try {
    await applyKnownTrackingPreference(sdk);
    sdk.Settings.setAppID(appId);
    sdk.Settings.setClientToken(clientToken);
    sdk.Settings.setAppName('Nevermore');
    sdk.Settings.setAutoLogAppEventsEnabled(true);
    sdk.Settings.setAdvertiserIDCollectionEnabled(true);
    sdk.Settings.initializeSDK();
    sdk.AppEventsLogger.logEvent(META_STANDARD_EVENTS.activatedApp);
  } catch (error) {
    console.warn('[Meta] Failed to initialize the Facebook SDK.', error);
  }
}

export function initMetaSdk(): Promise<void> {
  if (!initPromise) {
    initPromise = initialize();
  }
  return initPromise;
}

function withSdk(task: (sdk: FacebookSdk) => void): void {
  void initMetaSdk().then(() => {
    const sdk = loadSdk();
    if (!sdk) return;
    try {
      task(sdk);
    } catch (error) {
      console.warn('[Meta] Failed to log an app event.', error);
    }
  });
}

/** Ask for App Tracking Transparency after onboarding, then tell Meta the result. */
export async function requestMetaAdvertiserTracking(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  await initMetaSdk();
  const sdk = loadSdk();
  const tracking = loadTracking();
  if (!sdk || !tracking) return;
  try {
    const { status } = await tracking.requestTrackingPermissionsAsync();
    await sdk.Settings.setAdvertiserTrackingEnabled(status === 'granted');
  } catch (error) {
    console.warn('[Meta] Failed to update advertiser tracking.', error);
  }
}

export function logCompleteRegistration(method: RegistrationMethod = REGISTRATION_METHODS.email): void {
  withSdk((sdk) => {
    sdk.AppEventsLogger.logEvent(eventName(sdk, 'CompletedRegistration', META_STANDARD_EVENTS.completedRegistration), {
      [paramName(sdk, 'RegistrationMethod', 'fb_registration_method')]: method,
    });
  });
}

export function logMetaSubscriptionEvent(input: MetaPurchaseEventInput): void {
  withSdk((sdk) => {
    const name = eventName(
      sdk,
      metaPurchaseEventName(input.periodType) === META_STANDARD_EVENTS.startTrial ? 'StartTrial' : 'Subscribe',
      metaPurchaseEventName(input.periodType)
    );
    const params: Record<string, string | number> = {};
    if (input.currency) {
      params[paramName(sdk, 'Currency', 'fb_currency')] = input.currency;
    }
    if (input.productId) {
      params[paramName(sdk, 'ContentID', 'fb_content_id')] = input.productId;
    }
    if (typeof input.price === 'number') {
      sdk.AppEventsLogger.logEvent(name, input.price, params);
      return;
    }
    sdk.AppEventsLogger.logEvent(name, params);
  });
}
