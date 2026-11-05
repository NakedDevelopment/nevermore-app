const { config: sharedConfig } = require('./wdio.shared.conf.js');

// Point ANDROID_APP_PATH at an APK to have Appium install it fresh
// (e.g. android/app/build/outputs/apk/debug/app-debug.apk after `npm run android`).
// Leave it unset to reuse whatever build of com.nevermoreapp is already
// installed on the emulator/device (fastest for local iteration).
const appPath = process.env.ANDROID_APP_PATH;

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
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:deviceName': process.env.ANDROID_DEVICE_NAME || 'Android Emulator',
      'appium:appPackage': 'com.nevermoreapp',
      'appium:appActivity': '.MainActivity',
      'appium:noReset': !appPath,
      'appium:autoGrantPermissions': true,
      'appium:newCommandTimeout': 240,
      ...(appPath ? { 'appium:app': appPath } : {}),
    },
  ],
};
