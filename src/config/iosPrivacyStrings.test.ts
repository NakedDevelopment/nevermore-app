import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '../..');

const LOCATION_PURPOSE =
  'Nevermore does not use your location. This note is required because a notification service included in the app can reference location features.';

const META_TRACKING_PURPOSE =
  'Nevermore uses this identifier to measure which ads lead to installs and to understand which campaigns are working.';

type ExpoConfig = {
  ios?: {
    infoPlist?: Record<string, unknown>;
  };
};

function loadAppJson(): { expo: ExpoConfig } {
  return JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')) as { expo: ExpoConfig };
}

function evaluateAppConfig(config: ExpoConfig): ExpoConfig {
  const appConfig = require(path.join(root, 'app.config.js')) as (args: { config: ExpoConfig }) => ExpoConfig;
  return appConfig({ config });
}

describe('iOS privacy purpose strings', () => {
  it('sets an honest NSLocationWhenInUseUsageDescription in app.json', () => {
    const infoPlist = loadAppJson().expo.ios?.infoPlist ?? {};
    assert.equal(infoPlist.NSLocationWhenInUseUsageDescription, LOCATION_PURPOSE);
    assert.equal(infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription, undefined);
    assert.equal(infoPlist.NSLocationAlwaysUsageDescription, undefined);
    assert.doesNotMatch(LOCATION_PURPOSE, /collect/i);
    assert.doesNotMatch(LOCATION_PURPOSE, /\buses your location/i);
    assert.match(LOCATION_PURPOSE, /does not use your location/);
  });

  it('keeps the location string through app.config.js and leaves the Meta tracking string unchanged', () => {
    const source = fs.readFileSync(path.join(root, 'app.config.js'), 'utf8');
    assert.match(source, new RegExp(META_TRACKING_PURPOSE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));

    const resolved = evaluateAppConfig(loadAppJson().expo);
    const infoPlist = resolved.ios?.infoPlist ?? {};
    assert.equal(infoPlist.NSLocationWhenInUseUsageDescription, LOCATION_PURPOSE);
    assert.equal(infoPlist.NSUserTrackingUsageDescription, META_TRACKING_PURPOSE);
    assert.equal(infoPlist.NSLocationAlwaysAndWhenInUseUsageDescription, undefined);
    assert.deepEqual(infoPlist.UIBackgroundModes, ['audio', 'remote-notification']);
  });
});
