import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { parseTestLabSettingRead, type TestLabRead } from './firebaseTestLab';

type FirebaseTestLabNative = {
  readTestLabSetting: () => string | null;
};

/**
 * Reads `firebase.test.lab` on Android. iOS, web, and a binary that does not
 * include the module yet are normal devices: OneSignal stays on.
 * A not-ready read is not cached by the caller, so a later call can retry.
 */
export function readFirebaseTestLab(): TestLabRead {
  if (Platform.OS !== 'android') {
    return { ready: true, value: null };
  }
  try {
    const native = requireOptionalNativeModule<FirebaseTestLabNative>('FirebaseTestLab');
    if (!native || typeof native.readTestLabSetting !== 'function') {
      return { ready: true, value: null };
    }
    return parseTestLabSettingRead(native.readTestLabSetting());
  } catch {
    return { ready: true, value: null };
  }
}
