const { AndroidConfig, withAndroidManifest } = require('@expo/config-plugins');

/**
 * Meta (Facebook) SDK credentials.
 * Set both in the environment used for EAS Build and local prebuild.
 * EAS production already uses the "production" environment; add the vars there.
 * Do not put empty values in eas.json — those override dashboard secrets.
 *
 * EXPO_PUBLIC_META_APP_ID
 * EXPO_PUBLIC_META_CLIENT_TOKEN
 */
const META_APP_ID_ENV_KEYS = ['EXPO_PUBLIC_META_APP_ID', 'META_APP_ID'];
const META_CLIENT_TOKEN_ENV_KEYS = ['EXPO_PUBLIC_META_CLIENT_TOKEN', 'META_CLIENT_TOKEN'];

const TRACKING_USAGE_DESCRIPTION =
  'Nevermore uses this identifier to measure which ads lead to installs and to understand which campaigns are working.';

// Meta's SKAdNetwork IDs (developers.facebook.com/docs/SKAdNetwork).
const META_SKADNETWORK_IDS = ['v9wttpbfk9.skadnetwork', 'n38lu8286q.skadnetwork'];

function readEnv(keys) {
  for (const key of keys) {
    const value = process.env[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

function mergeSkAdNetworkItems(existing) {
  const items = Array.isArray(existing) ? [...existing] : [];
  const seen = new Set(
    items
      .map((item) => (item && item.SKAdNetworkIdentifier ? String(item.SKAdNetworkIdentifier).toLowerCase() : ''))
      .filter(Boolean)
  );
  for (const id of META_SKADNETWORK_IDS) {
    if (!seen.has(id)) {
      items.push({ SKAdNetworkIdentifier: id });
      seen.add(id);
    }
  }
  return items;
}

function withoutPlugin(plugins, pluginName) {
  return plugins.filter((plugin) => {
    if (plugin === pluginName) return false;
    return !(Array.isArray(plugin) && plugin[0] === pluginName);
  });
}

function withMetaAutoInitDisabled(config) {
  return withAndroidManifest(config, (modConfig) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(modConfig.modResults);
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      app,
      'com.facebook.sdk.AutoInitEnabled',
      'false'
    );
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      app,
      'com.facebook.sdk.AutoLogAppEventsEnabled',
      'false'
    );
    return modConfig;
  });
}

module.exports = ({ config }) => {
  const appId = readEnv(META_APP_ID_ENV_KEYS);
  const clientToken = readEnv(META_CLIENT_TOKEN_ENV_KEYS);
  const metaConfigured = Boolean(appId && clientToken);

  let plugins = withoutPlugin(config.plugins ?? [], 'expo-tracking-transparency');
  plugins = withoutPlugin(plugins, 'react-native-fbsdk-next');
  plugins.push([
    'expo-tracking-transparency',
    {
      userTrackingPermission: TRACKING_USAGE_DESCRIPTION,
    },
  ]);

  if (metaConfigured) {
    plugins.push([
      'react-native-fbsdk-next',
      {
        appID: appId,
        clientToken,
        displayName: 'Nevermore',
        scheme: `fb${appId}`,
        isAutoInitEnabled: true,
        autoLogAppEventsEnabled: true,
        advertiserIDCollectionEnabled: true,
        iosUserTrackingPermission: TRACKING_USAGE_DESCRIPTION,
      },
    ]);
  } else {
    console.warn(
      '[Meta] EXPO_PUBLIC_META_APP_ID and EXPO_PUBLIC_META_CLIENT_TOKEN are not both set. The Facebook SDK config plugin is skipped and the SDK will not initialize.'
    );
  }

  let next = {
    ...config,
    plugins,
    ios: {
      ...config.ios,
      infoPlist: {
        ...config.ios?.infoPlist,
        NSUserTrackingUsageDescription: TRACKING_USAGE_DESCRIPTION,
        SKAdNetworkItems: mergeSkAdNetworkItems(config.ios?.infoPlist?.SKAdNetworkItems),
      },
    },
  };

  if (!metaConfigured) {
    next = withMetaAutoInitDisabled(next);
  }

  return next;
};
