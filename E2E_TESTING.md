# E2E Testing (Appium + WebdriverIO)

This runs against a real dev-client build on an emulator/simulator or device — Expo Go is not supported (same constraint as the rest of the app, see `CLAUDE.md`).

## One-time local setup

1. **Java + Android SDK** (Android target): install Android Studio, set `ANDROID_HOME`/`ANDROID_SDK_ROOT`, and make sure `adb` is on your `PATH`.
2. **Xcode + Simulator** (iOS target, macOS only): install Xcode and the command line tools (`xcode-select --install`).
3. Install project deps (already added to `package.json`):
   ```bash
   npm install
   ```
4. Install the Appium drivers (one-time, downloads UiAutomator2 / XCUITest):
   ```bash
   npm run e2e:install-drivers
   ```
5. Optional sanity check of your environment:
   ```bash
   npx appium-doctor --android   # or --ios
   ```

## Build and install the app under test

Appium drives whatever build is already installed on the emulator/simulator by default (`noReset: true`). Build and launch it once per session:

```bash
npm run android   # boots/uses an emulator and installs com.nevermoreapp
# or
npm run ios       # boots/uses a simulator and installs com.nevermore.app
```

To have Appium install a specific build itself instead of reusing what's on the device, pass a path:

```bash
ANDROID_APP_PATH=android/app/build/outputs/apk/debug/app-debug.apk npm run e2e:android
IOS_APP_PATH=/path/to/YourApp.app npm run e2e:ios
```

## Run the tests

```bash
npm run e2e:android   # starts Appium (via @wdio/appium-service) and runs e2e/specs against Android
npm run e2e:ios       # same, against iOS
```

Override the target device/OS version via env vars: `ANDROID_DEVICE_NAME`, `IOS_DEVICE_NAME`, `IOS_PLATFORM_VERSION`.

## Project layout

- `wdio.shared.conf.js` — framework/reporter config shared by both platforms.
- `wdio.android.conf.js` / `wdio.ios.conf.js` — per-platform capabilities and the Appium service.
- `e2e/specs/*.e2e.js` — Mocha specs, run in `maxInstances: 1` (one session at a time).

## Locating elements

Prefer `testID` on RN components — WebdriverIO finds them via the accessibility id selector, e.g. `$('~signin-submit-button')`. `testID` currently flows through `Button`, `Input`/`PasswordInput`, and the Welcome/Sign In screens (`welcome-create-account-button`, `welcome-sign-in-link`, `signin-email-input`, `signin-password-input`, `signin-submit-button`). Add `testID` to a component as you write specs against it — most screens don't have one yet.
