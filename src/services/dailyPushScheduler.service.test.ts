import { describe, it, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const notifications = {
  schedule: 0,
  cancelAll: 0,
  cancelIds: [] as string[],
};

const require = createRequire(import.meta.url);
const notificationsId = require.resolve('expo-notifications');
require.cache[notificationsId] = {
  id: notificationsId,
  filename: notificationsId,
  loaded: true,
  exports: {
    setNotificationHandler() {},
    async cancelScheduledNotificationAsync(id: string) {
      notifications.cancelIds.push(id);
    },
    async cancelAllScheduledNotificationsAsync() {
      notifications.cancelAll += 1;
    },
    async scheduleNotificationAsync() {
      notifications.schedule += 1;
      return 'should-not-schedule';
    },
  },
} as NodeJS.Module;

function installMemoryLocalStorage(): void {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (key: string) => (mem.has(key) ? mem.get(key)! : null),
    setItem: (key: string, value: string) => {
      mem.set(key, String(value));
    },
    removeItem: (key: string) => {
      mem.delete(key);
    },
    clear: () => {
      mem.clear();
    },
    key: (index: number) => Array.from(mem.keys())[index] ?? null,
    get length() {
      return mem.size;
    },
  };
  const target = globalThis as typeof globalThis & {
    window?: typeof globalThis;
    localStorage?: typeof storage;
  };
  target.window = globalThis;
  target.localStorage = storage;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

type Scheduler = typeof import('./dailyPushScheduler.service');
type PushStore = typeof import('../store/pushNotificationStore');

let syncDailyPushScheduleFromState: Scheduler['syncDailyPushScheduleFromState'];
let cancelScheduledDailyPushes: Scheduler['cancelScheduledDailyPushes'];
let usePushNotificationStore: PushStore['usePushNotificationStore'];
let bindPushNotificationsToUser: PushStore['bindPushNotificationsToUser'];

before(async () => {
  installMemoryLocalStorage();
  const scheduler = await import('./dailyPushScheduler.service');
  const store = await import('../store/pushNotificationStore');
  syncDailyPushScheduleFromState = scheduler.syncDailyPushScheduleFromState;
  cancelScheduledDailyPushes = scheduler.cancelScheduledDailyPushes;
  usePushNotificationStore = store.usePushNotificationStore;
  bindPushNotificationsToUser = store.bindPushNotificationsToUser;
});

beforeEach(async () => {
  notifications.schedule = 0;
  notifications.cancelAll = 0;
  notifications.cancelIds = [];
  (globalThis as typeof globalThis & { localStorage: { clear: () => void } }).localStorage.clear();
  await bindPushNotificationsToUser(null);
  usePushNotificationStore.getState().resetPushNotificationState();
});

async function persistedIds(userId: string): Promise<string[] | null> {
  const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
  const raw = await AsyncStorage.getItem(`push-notification-storage:${userId}`);
  if (!raw) return null;
  const parsed = JSON.parse(raw) as { state?: { scheduledNotificationIds?: string[] } };
  return parsed.state?.scheduledNotificationIds ?? null;
}

describe('daily push scheduler does not register local notifications', () => {
  it('cancels pending notifications and clears stored ids for an opted-in signed-in user', async () => {
    await bindPushNotificationsToUser('user-signed-in');
    usePushNotificationStore.setState({
      notificationsEnabled: true,
      optInScreenCompleted: true,
      optedInAt: '2026-06-01T12:00:00.000Z',
      deliveryHour: 18,
      deliveryMinute: 30,
      nextMessageDay: 4,
      scheduledNotificationIds: ['local-day-4', 'local-day-5'],
    });
    await flush();
    assert.deepEqual(await persistedIds('user-signed-in'), ['local-day-4', 'local-day-5']);

    await syncDailyPushScheduleFromState();
    await flush();

    assert.equal(notifications.schedule, 0);
    assert.equal(notifications.cancelAll, 1);
    assert.deepEqual(notifications.cancelIds, ['local-day-4', 'local-day-5']);
    assert.deepEqual(usePushNotificationStore.getState().scheduledNotificationIds, []);
    assert.equal(usePushNotificationStore.getState().notificationsEnabled, true);
    assert.deepEqual(await persistedIds('user-signed-in'), []);
  });

  it('cancels pending notifications and clears ids when nobody is signed in', async () => {
    await bindPushNotificationsToUser(null);
    usePushNotificationStore.setState({
      scheduledNotificationIds: ['stale-signed-out'],
    });

    await syncDailyPushScheduleFromState();

    assert.equal(notifications.schedule, 0);
    assert.equal(notifications.cancelAll, 1);
    assert.deepEqual(notifications.cancelIds, ['stale-signed-out']);
    assert.deepEqual(usePushNotificationStore.getState().scheduledNotificationIds, []);
    assert.equal(usePushNotificationStore.getState().notificationsEnabled, false);
  });

  it('cancelScheduledDailyPushes also clears the queue without scheduling', async () => {
    await bindPushNotificationsToUser('user-sign-out');
    usePushNotificationStore.setState({
      scheduledNotificationIds: ['leftover'],
    });

    await cancelScheduledDailyPushes();
    await flush();

    assert.equal(notifications.schedule, 0);
    assert.equal(notifications.cancelAll, 1);
    assert.deepEqual(usePushNotificationStore.getState().scheduledNotificationIds, []);
    assert.deepEqual(await persistedIds('user-sign-out'), []);
  });
});

describe('T28 entry points and OneSignal stay in place', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const screen = fs.readFileSync(
    path.join(root, 'src/navigation/screens/NotificationOptIn.tsx'),
    'utf8'
  );
  const scheduler = fs.readFileSync(
    path.join(root, 'src/services/dailyPushScheduler.service.ts'),
    'utf8'
  );
  const onesignal = fs.readFileSync(path.join(root, 'src/services/onesignal.service.ts'), 'utf8');
  const auth = fs.readFileSync(path.join(root, 'src/store/authStore.ts'), 'utf8');
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };

  it('launch and sign-in call the cancel-only sync and never schedule', () => {
    assert.equal(scheduler.includes('scheduleNotificationAsync'), false);
    assert.match(scheduler, /cancelAllScheduledNotificationsAsync/);
    assert.match(scheduler, /setScheduledNotificationIds\(\[\]\)/);
    assert.match(
      app,
      /initOneSignal\(\)\.then\(\(\) => authReady\.then\(\(\) => syncDailyPushScheduleFromState\(\)\)\)/
    );
    const signInEffect = app.slice(app.indexOf('if (!isAuthenticated || !user?.$id) return;'));
    assert.match(signInEffect, /identifyOneSignalUser\(user\.\$id, user\.email\)/);
    assert.match(signInEffect, /syncDailyPushScheduleFromState\(\)/);
    assert.equal(app.includes('scheduleNotificationAsync'), false);
    assert.equal(app.includes('scheduleRemainingDailyPushes'), false);
  });

  it('Yes, remind me asks permission and saves opt-in without scheduling', () => {
    const enableStart = screen.indexOf('const handleEnableNotifications');
    const notNowStart = screen.indexOf('const handleNotNow');
    const enable = screen.slice(enableStart, notNowStart);
    const notNow = screen.slice(notNowStart, screen.indexOf('return (', notNowStart));

    assert.match(enable, /requestPermission: requestPushPermission/);
    assert.match(enable, /markPromptFinished\(true\)/);
    assert.match(enable, /syncDailyPushScheduleFromState/);
    assert.equal(enable.includes('scheduleNotificationAsync'), false);
    assert.match(screen, /setDailyPushTags\(1, enabled\)/);
    assert.match(screen, /setNotificationsEnabled\(enabled\)/);
    assert.match(screen, /recordOptIn\(/);

    assert.equal(notNow.includes('requestPushPermission'), false);
    assert.match(notNow, /setNotificationsEnabled\(false\)/);
    assert.match(notNow, /setDailyPushTags\(1, false\)/);
    assert.match(notNow, /cancelScheduledDailyPushes/);
    assert.equal(notNow.includes('scheduleNotificationAsync'), false);
  });

  it('keeps OneSignal init, identity, logout, tags, and the expo-notifications fallback', () => {
    const initStart = onesignal.indexOf('export async function initOneSignal');
    const initEnd = onesignal.indexOf('export async function identifyOneSignalUser');
    const initFn = onesignal.slice(initStart, initEnd);
    assert.match(initFn, /skipOneSignalOnThisDevice\(\)/);
    assert.match(initFn, /OneSignal\.initialize\(appId\)/);
    assert.match(onesignal, /\[OneSignal\] registration skipped: firebase test lab device/);

    const identifyFn = onesignal.slice(initEnd, onesignal.indexOf('export async function logoutOneSignal'));
    assert.match(identifyFn, /OneSignal\.login\(appUserId\)/);
    assert.match(identifyFn, /internalTesterTag\(email\)/);

    assert.match(onesignal, /OneSignal\.logout\(\)/);
    assert.match(onesignal, /OneSignal\.User\.addTags\(dailyPushTagValues\(nextMessageDay, active\)\)/);
    assert.match(onesignal, /OneSignal\.Notifications\.requestPermission\(true\)/);
    assert.match(onesignal, /syncLocalPermissionAfterRemote/);
    assert.match(auth, /identifyOneSignalUser\(userId, email\)/);
    assert.match(auth, /await logoutOneSignal\(\)/);
    assert.equal(typeof packageJson.dependencies['expo-notifications'], 'string');
  });
});
