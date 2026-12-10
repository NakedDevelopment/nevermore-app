import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('iOS purpose strings for linked libraries', () => {
  const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../../app.json'), 'utf8')) as {
    expo: {
      ios: { infoPlist: Record<string, unknown> };
      plugins: unknown[];
    };
  };

  it('declares the usage descriptions Apple flags for location, motion, and photos', () => {
    const info = app.expo.ios.infoPlist;
    assert.equal(
      info.NSLocationWhenInUseUsageDescription,
      "Nevermore doesn't use your location. This permission is only referenced by a library and is never requested."
    );
    assert.equal(
      info.NSMotionUsageDescription,
      "Nevermore doesn't use motion data. This permission is only referenced by a library and is never requested."
    );
    assert.equal(
      info.NSPhotoLibraryUsageDescription,
      "Nevermore doesn't access your photos. This permission is only referenced by a library and is never requested."
    );
    assert.equal(info.NSLocationAlwaysAndWhenInUseUsageDescription, undefined);
    assert.equal(info.NSLocationAlwaysUsageDescription, undefined);
  });

  it('keeps OneSignal on production APNs and leaves its location module unlinked', () => {
    const oneSignal = app.expo.plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'onesignal-expo-plugin'
    ) as [string, { mode?: string; disableLocation?: boolean }] | undefined;
    assert.ok(oneSignal);
    assert.equal(oneSignal[1].mode, 'production');
    assert.equal(oneSignal[1].disableLocation, true);
  });
});
