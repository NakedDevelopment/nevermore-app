import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isFirebaseTestLabSetting,
  parseTestLabSettingRead,
  shouldSkipOneSignalForTestLab,
} from './firebaseTestLab';
import { internalTesterTag, isExampleComAccount } from './onesignal.audience';

const root = path.resolve(import.meta.dirname, '../..');

describe('firebase.test.lab setting', () => {
  it('skips OneSignal only when the setting is exactly true', () => {
    assert.equal(isFirebaseTestLabSetting('true'), true);
    for (const value of [null, undefined, '', 'false', 'TRUE', '1', ' true ', 'true ']) {
      assert.equal(isFirebaseTestLabSetting(value), false, String(value));
    }

    assert.deepEqual(parseTestLabSettingRead('true'), { ready: true, value: 'true' });
    assert.deepEqual(parseTestLabSettingRead(''), { ready: true, value: null });
    assert.deepEqual(parseTestLabSettingRead('false'), { ready: true, value: 'false' });
    assert.deepEqual(parseTestLabSettingRead('unavailable'), { ready: false });
    assert.deepEqual(parseTestLabSettingRead(null), { ready: false });
    assert.deepEqual(parseTestLabSettingRead(undefined), { ready: false });

    assert.equal(shouldSkipOneSignalForTestLab({ ready: true, value: 'true' }), true);
    assert.equal(shouldSkipOneSignalForTestLab({ ready: true, value: null }), false);
    assert.equal(shouldSkipOneSignalForTestLab({ ready: true, value: 'false' }), false);
    assert.equal(shouldSkipOneSignalForTestLab({ ready: false }), false);
  });

  it('reads Settings.System firebase.test.lab from a local Expo module and does not log the value', () => {
    const kotlin = fs.readFileSync(
      path.join(
        root,
        'modules/firebase-test-lab/android/src/main/java/expo/modules/firebasetestlab/FirebaseTestLabModule.kt'
      ),
      'utf8'
    );
    assert.match(kotlin, /Settings\.System\.getString\(context\.contentResolver, "firebase\.test\.lab"\)/);
    assert.match(kotlin, /Name\("FirebaseTestLab"\)/);
    assert.doesNotMatch(kotlin, /Log\.|println|ONESIGNAL|appId|subscription|token/i);

    const config = JSON.parse(
      fs.readFileSync(path.join(root, 'modules/firebase-test-lab/expo-module.config.json'), 'utf8')
    ) as { platforms: string[]; android: { modules: string[] } };
    assert.deepEqual(config.platforms, ['android']);
    assert.deepEqual(config.android.modules, ['expo.modules.firebasetestlab.FirebaseTestLabModule']);

    const modulePackage = JSON.parse(
      fs.readFileSync(path.join(root, 'modules/firebase-test-lab/package.json'), 'utf8')
    ) as { dependencies?: Record<string, string> };
    assert.equal(modulePackage.dependencies, undefined);

    const appPackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      expo?: { autolinking?: { nativeModulesDir?: string } };
    };
    assert.equal(appPackage.expo?.autolinking?.nativeModulesDir, './modules');
    assert.equal(appPackage.dependencies['@react-native-firebase/app'], undefined);

    const reader = fs.readFileSync(path.join(import.meta.dirname, 'firebaseTestLabReader.ts'), 'utf8');
    assert.match(reader, /requireOptionalNativeModule<FirebaseTestLabNative>\('FirebaseTestLab'\)/);
    assert.equal(reader.includes('console.'), false);
    assert.match(reader, /Platform\.OS !== 'android'/);
  });
});

describe('QA internal_tester tag', () => {
  it('tags only an @example.com address, with no personal data', () => {
    assert.equal(isExampleComAccount('qa.user@example.com'), true);
    assert.equal(isExampleComAccount('  QA.User@Example.COM  '), true);
    assert.deepEqual(internalTesterTag('qa.user@example.com'), { internal_tester: '1' });
    assert.equal(JSON.stringify(internalTesterTag('qa.user@example.com')).includes('qa.user'), false);

    for (const email of [
      null,
      undefined,
      '',
      'not-an-email',
      '@example.com',
      'user@example.com.evil.test',
      'user@notexample.com',
      'user@sub.example.com',
      'user@example.org',
      'user@@example.com',
      'user@example.com@example.com',
      'real.user@nevermoreapp.com',
    ]) {
      assert.equal(isExampleComAccount(email), false, String(email));
      assert.equal(internalTesterTag(email), null, String(email));
    }
  });
});

describe('OneSignal lab skip and QA tag wiring', () => {
  const service = fs.readFileSync(path.join(import.meta.dirname, 'onesignal.service.ts'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const auth = fs.readFileSync(path.join(root, 'src/store/authStore.ts'), 'utf8');

  it('returns before initialize and login on a test lab device', () => {
    const initStart = service.indexOf('export async function initOneSignal');
    const initEnd = service.indexOf('export async function identifyOneSignalUser');
    const initFn = service.slice(initStart, initEnd);
    const skipAt = initFn.indexOf('skipOneSignalOnThisDevice()');
    const initializeAt = initFn.indexOf('OneSignal.initialize(appId)');
    assert.ok(skipAt >= 0 && initializeAt > skipAt);
    assert.equal(initFn.includes('requestPermission'), false);
    assert.equal(initFn.includes('OneSignal.login'), false);

    const identifyStart = initEnd;
    const identifyEnd = service.indexOf('export async function logoutOneSignal');
    const identifyFn = service.slice(identifyStart, identifyEnd);
    const identifySkip = identifyFn.indexOf('skipOneSignalOnThisDevice()');
    const loginAt = identifyFn.indexOf('OneSignal.login(appUserId)');
    const tagAt = identifyFn.indexOf('internalTesterTag(email)');
    const addAt = identifyFn.indexOf('OneSignal.User.addTags(tag)');
    assert.ok(identifySkip >= 0 && identifySkip < loginAt);
    assert.ok(loginAt < tagAt && tagAt < addAt);
    assert.match(identifyFn, /if \(tag\)/);

    const logoutFn = service.slice(identifyEnd, service.indexOf('async function readLocalNotificationGranted'));
    assert.match(logoutFn, /OneSignal\.logout\(\)/);
    assert.equal(logoutFn.includes('skipOneSignalOnThisDevice'), false);
    assert.equal(logoutFn.includes('internal_tester'), false);

    const permissionStart = service.indexOf('export async function requestPushPermission');
    const permissionFn = service.slice(permissionStart, service.indexOf('export function setDailyPushTags'));
    assert.match(permissionFn, /OneSignal\.Notifications\.requestPermission\(true\)/);
    assert.match(permissionFn, /if \(!initialized\) return/);

    assert.match(app, /initOneSignal\(\)\.then\(\(\) => authReady\.then\(\(\) => syncDailyPushScheduleFromState\(\)\)\)/);
    assert.match(app, /identifyOneSignalUser\(user\.\$id, user\.email\)/);
    assert.match(auth, /identifyOneSignalUser\(userId, email\)/);
    assert.match(auth, /await logoutOneSignal\(\)/);
  });

  it('does not log the App ID, a token, a subscription id, or an email', () => {
    const calls = service.match(/console\.(log|warn|error)\(([^)]*)\)/g) ?? [];
    assert.ok(calls.length > 0);
    for (const call of calls) {
      assert.equal(call.includes('appId'), false, call);
      assert.equal(call.includes('token'), false, call);
      assert.equal(call.includes('subscriptionId'), false, call);
      assert.equal(call.includes('email'), false, call);
    }
    assert.equal(service.includes('console.log(appId'), false);
    assert.equal(service.includes('console.log(token'), false);
    assert.equal(service.includes('console.log(subscriptionId'), false);
    assert.equal(service.includes('console.log(email'), false);
    assert.match(service, /hasToken: Boolean\(token\)/);
    assert.match(service, /hasSubscriptionId: Boolean\(subscriptionId\)/);
    assert.match(service, /\[OneSignal\] registration skipped: firebase test lab device/);
  });
});
