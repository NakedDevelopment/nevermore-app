import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');

type EasJson = {
  cli?: { appVersionSource?: string };
  build?: Record<string, {
    extends?: string;
    autoIncrement?: boolean;
    android?: { buildType?: string };
  }>;
  submit?: Record<string, { android?: Record<string, unknown>; ios?: Record<string, unknown> }>;
};

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function loadEas(): EasJson {
  return JSON.parse(read('eas.json')) as EasJson;
}

describe('Play internal submit config', () => {
  it('uses the EAS-stored key, internal track, and a draft release', () => {
    const eas = loadEas();
    const android = eas.submit?.production?.android ?? {};
    assert.equal(eas.cli?.appVersionSource, 'remote');
    assert.equal('serviceAccountKeyPath' in android, false);
    assert.equal(android.track, 'internal');
    assert.equal(android.releaseStatus, 'draft');
    assert.equal(read('eas.json').includes('serviceAccountKeyPath'), false);
    assert.equal(read('eas.json').includes('play-service-account'), false);
    assert.match(read('.gitignore'), /^play-service-account\.json$/m);

    for (const profile of Object.values(eas.submit ?? {})) {
      assert.notEqual(profile.android?.track, 'production');
      assert.notEqual(profile.ios?.track, 'production');
    }
  });

  it('keeps the Play production profile in eas.json', () => {
    const eas = loadEas();
    assert.equal(eas.build?.production?.autoIncrement, true);
    assert.equal(eas.build?.production?.android?.buildType, 'app-bundle');
  });

  it('adds production-apk for QA builds without a submit entry', () => {
    const eas = loadEas();
    const profile = eas.build?.['production-apk'];
    assert.equal(profile?.extends, 'production');
    assert.equal(profile?.android?.buildType, 'apk');
    assert.equal(profile?.autoIncrement, undefined);
    assert.equal(eas.cli?.appVersionSource, 'remote');
    assert.equal(eas.submit?.['production-apk'], undefined);
  });

  it('keeps the marketing version in app.json and omits remote build numbers', () => {
    const app = JSON.parse(read('app.json')) as {
      expo: { version: string; ios: Record<string, unknown>; android: Record<string, unknown> };
    };
    assert.equal(app.expo.version, '1.0.4');
    assert.equal(Object.hasOwn(app.expo.ios, 'buildNumber'), false);
    assert.equal(Object.hasOwn(app.expo.android, 'versionCode'), false);
  });

  it('documents the version seed and both upload commands', () => {
    const doc = read('docs/PLAY_INTERNAL_SUBMIT.md');
    assert.match(doc, /eas build:version:set -p android -e production/);
    assert.match(doc, /enter `28`/);
    assert.match(doc, /Next production build is \*\*29\*\*/);
    assert.match(doc, /eas build:version:set -p ios -e production/);
    assert.match(doc, /enter `127`/);
    assert.match(doc, /Next production build is \*\*128\*\*/);
    assert.match(doc, /eas build -p android --profile production --auto-submit --non-interactive/);
    assert.match(
      doc,
      /eas submit -p android --profile production --path <local \.aab> --non-interactive/
    );
    assert.match(doc, /versionCode` \| `25`/);
    assert.match(doc, /buildNumber` \| `127`/);
  });

  it('allows the Android workflow only as a hand run', () => {
    const workflow = read('.eas/workflows/submit-android.yml');
    assert.match(workflow, /workflow_dispatch/);
    assert.match(workflow, /profile: production/);
    assert.match(workflow, /platform: android/);
    assert.doesNotMatch(workflow, /^\s*(push|pull_request|pull_request_target|schedule|ref_delete)\s*:/m);
    assert.doesNotMatch(workflow, /track:\s*production/);
    assert.doesNotMatch(workflow, /serviceAccountKeyPath/);
    assert.doesNotMatch(workflow, /EXPO_TOKEN\s*[:=]/);
  });
});
