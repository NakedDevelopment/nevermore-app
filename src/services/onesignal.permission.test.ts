import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  clientNotificationTypes,
  dailyPushTagValues,
  formatRegistrationLog,
  requestRemoteThenLocal,
  syncLocalPermissionAfterRemote,
} from './onesignal.registration';

const root = path.resolve(import.meta.dirname, '../..');

describe('OneSignal registration vs local permission', () => {
  it('asks for local permission after the remote registration attempt, not inside it', () => {
    const service = fs.readFileSync(path.join(import.meta.dirname, 'onesignal.service.ts'), 'utf8');
    const helper = fs.readFileSync(path.join(import.meta.dirname, 'onesignal.registration.ts'), 'utf8');
    const start = service.indexOf('export async function requestPushPermission');
    const end = service.indexOf('export function setDailyPushTags');
    const fn = service.slice(start, end);

    assert.match(fn, /requestRemoteThenLocal/);
    assert.match(service, /must not block local scheduling/);

    const helperStart = helper.indexOf('export async function requestRemoteThenLocal');
    const helperFn = helper.slice(helperStart);
    const remoteTry = helperFn.indexOf('try {');
    const remoteCatch = helperFn.indexOf('} catch');
    const localCall = helperFn.indexOf('return await input.requestLocal()');

    assert.ok(remoteTry >= 0);
    assert.ok(remoteCatch > remoteTry);
    assert.ok(localCall > remoteCatch);

    const permissionCall = fn.indexOf('OneSignal.Notifications.requestPermission(true)');
    const presentedFlag = fn.indexOf('remotePromptPresented = true');
    assert.ok(permissionCall > 0);
    assert.ok(presentedFlag > permissionCall);
    assert.match(fn, /syncLocalPermissionAfterRemote/);
    assert.equal(fn.includes('requestPermissionsAsync'), false);

    const scheduler = fs.readFileSync(
      path.join(root, 'src/services/dailyPushScheduler.service.ts'),
      'utf8'
    );
    assert.equal(scheduler.includes('scheduleNotificationAsync'), false);
    assert.match(scheduler, /cancelAllScheduledNotificationsAsync/);
    assert.match(scheduler, /setScheduledNotificationIds\(\[\]\)/);
  });

  it('still schedules locally when OneSignal throws or the App ID is missing', async () => {
    let remoteCalls = 0;
    let localCalls = 0;

    const thrown = await requestRemoteThenLocal({
      isWeb: false,
      configured: true,
      requestRemote: async () => {
        remoteCalls += 1;
        throw new Error('remote registration failed');
      },
      requestLocal: async () => {
        localCalls += 1;
        return true;
      },
      onMissingAppId: () => {},
      onRemoteFailed: () => {},
      onLocalFailed: () => {},
      onAfterRemote: () => {},
    });

    assert.equal(thrown, true);
    assert.equal(remoteCalls, 1);
    assert.equal(localCalls, 1);

    remoteCalls = 0;
    localCalls = 0;
    const missing = await requestRemoteThenLocal({
      isWeb: false,
      configured: false,
      requestRemote: async () => {
        remoteCalls += 1;
        throw new Error('should not run');
      },
      requestLocal: async () => {
        localCalls += 1;
        return true;
      },
      onMissingAppId: () => {},
      onRemoteFailed: () => {},
      onLocalFailed: () => {},
      onAfterRemote: () => {},
    });

    assert.equal(missing, true);
    assert.equal(remoteCalls, 0);
    assert.equal(localCalls, 1);
  });

  it('returns false when the local prompt throws, and does nothing on web', async () => {
    const localFailed = await requestRemoteThenLocal({
      isWeb: false,
      configured: true,
      requestRemote: async () => {},
      requestLocal: async () => {
        throw new Error('local prompt failed');
      },
      onMissingAppId: () => {},
      onRemoteFailed: () => {},
      onLocalFailed: () => {},
      onAfterRemote: () => {},
    });
    assert.equal(localFailed, false);

    let called = 0;
    const web = await requestRemoteThenLocal({
      isWeb: true,
      configured: true,
      requestRemote: async () => {
        called += 1;
      },
      requestLocal: async () => {
        called += 1;
        return true;
      },
      onMissingAppId: () => {},
      onRemoteFailed: () => {},
      onLocalFailed: () => {},
      onAfterRemote: () => {},
    });
    assert.equal(web, false);
    assert.equal(called, 0);
  });

  it('makes one OS request on deny, and does not prompt again after a OneSignal grant', async () => {
    const silent = {
      onMissingAppId: () => {},
      onRemoteFailed: () => {},
      onLocalFailed: () => {},
      onAfterRemote: () => {},
    };

    let remoteRequests = 0;
    let localReads = 0;
    let localRequests = 0;
    let remotePromptPresented = false;
    let remoteGranted = false;

    const denied = await requestRemoteThenLocal({
      isWeb: false,
      configured: true,
      requestRemote: async () => {
        remoteRequests += 1;
        remotePromptPresented = true;
        remoteGranted = false;
      },
      requestLocal: () =>
        syncLocalPermissionAfterRemote({
          remotePromptPresented,
          remoteGranted,
          readLocalGranted: async () => {
            localReads += 1;
            return false;
          },
          requestLocal: async () => {
            localRequests += 1;
            return false;
          },
        }),
      ...silent,
    });

    assert.equal(denied, false);
    assert.equal(remoteRequests, 1);
    assert.equal(localReads, 1);
    assert.equal(localRequests, 0);

    remoteRequests = 0;
    localReads = 0;
    localRequests = 0;
    remotePromptPresented = false;
    remoteGranted = false;

    const allowed = await requestRemoteThenLocal({
      isWeb: false,
      configured: true,
      requestRemote: async () => {
        remoteRequests += 1;
        remotePromptPresented = true;
        remoteGranted = true;
      },
      requestLocal: () =>
        syncLocalPermissionAfterRemote({
          remotePromptPresented,
          remoteGranted,
          readLocalGranted: async () => {
            localReads += 1;
            return true;
          },
          requestLocal: async () => {
            localRequests += 1;
            return true;
          },
        }),
      ...silent,
    });

    assert.equal(allowed, true);
    assert.equal(remoteRequests, 1);
    assert.equal(localReads, 1);
    assert.equal(localRequests, 0);

    const grantedWithoutLocalRead = await syncLocalPermissionAfterRemote({
      remotePromptPresented: true,
      remoteGranted: true,
      readLocalGranted: async () => false,
      requestLocal: async () => {
        throw new Error('must not prompt after a OneSignal grant');
      },
    });
    assert.equal(grantedWithoutLocalRead, true);

    remoteRequests = 0;
    localRequests = 0;
    const threw = await requestRemoteThenLocal({
      isWeb: false,
      configured: true,
      requestRemote: async () => {
        remoteRequests += 1;
        throw new Error('remote registration failed before the prompt');
      },
      requestLocal: () =>
        syncLocalPermissionAfterRemote({
          remotePromptPresented: false,
          remoteGranted: false,
          readLocalGranted: async () => false,
          requestLocal: async () => {
            localRequests += 1;
            return true;
          },
        }),
      ...silent,
    });
    assert.equal(threw, true);
    assert.equal(remoteRequests, 1);
    assert.equal(localRequests, 1);
  });
});

describe('OneSignal registration log and daily tag', () => {
  it('sets daily_push_active to 1 only when the prompt was allowed', () => {
    assert.equal(dailyPushTagValues(1, true).daily_push_active, '1');
    assert.equal(dailyPushTagValues(1, false).daily_push_active, '0');
    assert.equal(dailyPushTagValues(1, true).daily_push_next_day, '1');

    const service = fs.readFileSync(path.join(import.meta.dirname, 'onesignal.service.ts'), 'utf8');
    assert.match(service, /OneSignal\.User\.addTags\(dailyPushTagValues\(nextMessageDay, active\)\)/);
  });

  it('maps the client-known notification_types and omits ids and tokens from the log line', () => {
    assert.equal(
      clientNotificationTypes({ permissionGranted: false, optedIn: false, hasToken: false }),
      0
    );
    assert.equal(
      clientNotificationTypes({ permissionGranted: true, optedIn: false, hasToken: true }),
      -2
    );
    assert.equal(
      clientNotificationTypes({ permissionGranted: true, optedIn: true, hasToken: true }),
      1
    );
    assert.equal(
      clientNotificationTypes({ permissionGranted: true, optedIn: true, hasToken: false }),
      null
    );

    const line = formatRegistrationLog({
      phase: 'opt-in',
      platform: 'android',
      configured: true,
      initialized: true,
      permissionGranted: false,
      optedIn: false,
      hasSubscriptionId: true,
      hasToken: false,
      notification_types: 0,
      remoteFailed: false,
    });
    assert.match(line, /\[OneSignal\] registration/);
    assert.match(line, /notification_types=0/);
    assert.match(line, /notification_types_source=client/);
    assert.match(line, /hasToken=false/);
    assert.equal(line.includes('ONESIGNAL_APP_ID'), false);

    const registrationSource = fs.readFileSync(
      path.join(import.meta.dirname, 'onesignal.registration.ts'),
      'utf8'
    );
    assert.equal(registrationSource.includes('ONESIGNAL_APP_ID'), false);
    assert.equal(registrationSource.includes('appId'), false);
  });

  it('does not print the App ID or push token from the service log', () => {
    const service = fs.readFileSync(path.join(import.meta.dirname, 'onesignal.service.ts'), 'utf8');
    assert.equal(service.includes('console.log(token'), false);
    assert.equal(service.includes('console.log(subscriptionId'), false);
    assert.equal(service.includes('console.log(appId'), false);
    assert.match(service, /hasToken: Boolean\(token\)/);
    assert.match(service, /hasSubscriptionId: Boolean\(subscriptionId\)/);
  });
});

describe('push permission is requested only from the opt-in button', () => {
  it('keeps OneSignal.initialize at launch and requestPermission on the enable handler', () => {
    const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
    const screen = fs.readFileSync(
      path.join(root, 'src/navigation/screens/NotificationOptIn.tsx'),
      'utf8'
    );
    const service = fs.readFileSync(path.join(import.meta.dirname, 'onesignal.service.ts'), 'utf8');

    assert.match(app, /initOneSignal\(/);
    assert.equal(app.includes('requestPushPermission'), false);
    assert.equal(app.includes('requestPermission'), false);

    const enableStart = screen.indexOf('const handleEnableNotifications');
    const notNowStart = screen.indexOf('const handleNotNow');
    const enable = screen.slice(enableStart, notNowStart);
    const notNow = screen.slice(notNowStart, screen.indexOf('return (', notNowStart));

    assert.match(enable, /requestPushPermission/);
    assert.match(enable, /markPromptFinished\(true\)/);
    assert.match(enable, /syncDailyPushScheduleFromState/);
    assert.match(screen, /setDailyPushTags\(1, enabled\)/);
    assert.equal(notNow.includes('requestPushPermission'), false);
    assert.equal(notNow.includes('syncDailyPushScheduleFromState'), false);

    assert.match(service, /OneSignal\.initialize\(appId\)/);
    assert.match(service, /OneSignal\.Notifications\.requestPermission\(true\)/);
    const initStart = service.indexOf('export async function initOneSignal');
    const initEnd = service.indexOf('export async function identifyOneSignalUser');
    const initFn = service.slice(initStart, initEnd);
    assert.equal(initFn.includes('requestPermission'), false);
  });
});

describe('Android POST_NOTIFICATIONS and OneSignal registration path', () => {
  it('keeps POST_NOTIFICATIONS in the expo-notifications manifest and does not block it', () => {
    const libraryManifest = fs.readFileSync(
      path.join(root, 'node_modules/expo-notifications/android/src/main/AndroidManifest.xml'),
      'utf8'
    );
    assert.match(libraryManifest, /android\.permission\.POST_NOTIFICATIONS/);

    const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')) as {
      expo: {
        android?: { permissions?: string[]; blockedPermissions?: string[]; googleServicesFile?: string };
        plugins: unknown[];
      };
    };
    const blocked = app.expo.android?.blockedPermissions ?? [];
    assert.equal(blocked.includes('android.permission.POST_NOTIFICATIONS'), false);
    assert.equal(
      app.expo.android?.permissions?.includes('android.permission.POST_NOTIFICATIONS'),
      true
    );
    assert.equal(app.expo.android?.googleServicesFile, undefined);

    const oneSignal = app.expo.plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'onesignal-expo-plugin'
    ) as [string, { enableFirebaseInstallationId?: boolean; smallIcons?: string[] }] | undefined;
    assert.ok(oneSignal);
    assert.equal(oneSignal[1].enableFirebaseInstallationId, undefined);
    assert.deepEqual(oneSignal[1].smallIcons, ['./src/assets/notification_icon_android.png']);

    assert.equal(fs.existsSync(path.join(root, 'google-services.json')), false);
    const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    assert.equal(packageJson.dependencies['react-native-onesignal'], '^5.5.17');
    assert.equal(packageJson.dependencies['@react-native-firebase/app'], undefined);
    assert.equal(packageJson.dependencies['@react-native-firebase/messaging'], undefined);
  });
});
