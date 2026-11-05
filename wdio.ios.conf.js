const { config: sharedConfig } = require('./wdio.shared.conf.js');

// Point IOS_APP_PATH at a .app bundle to have Appium install it fresh
// (e.g. the build output under ~/Library/Developer/Xcode/DerivedData after `npm run ios`).
// Leave it unset to reuse whatever build of com.nevermore.app is already
// installed on the simulator (fastest for local iteration).
const appPath = process.env.IOS_APP_PATH;

exports.config = {
  ...sharedConfig,

  port: 4723,

  services: [
    [
      'appium',
      {
        args: {},
        command: 'appium',
      },
    ],
  ],

  capabilities: [
    {
      platformName: 'iOS',
      'appium:automationName': 'XCUITest',
      'appium:deviceName': process.env.IOS_DEVICE_NAME || 'iPhone 15',
      'appium:platformVersion': process.env.IOS_PLATFORM_VERSION || '17.5',
      'appium:bundleId': 'com.nevermore.app',
      'appium:noReset': !appPath,
      'appium:newCommandTimeout': 240,
      ...(appPath ? { 'appium:app': appPath } : {}),
    },
  ],
};
