import AsyncStorage from '@react-native-async-storage/async-storage';
import { createPurposeBinding } from './userPurposeBinding';

export { PURPOSE_STORAGE_KEY, isStoredPurpose, type StoredPurpose } from './userPurposeBinding';

const purposeBinding = createPurposeBinding({
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
});

export const bindPurposeToUser = purposeBinding.bind;
export const forgetPurpose = purposeBinding.forget;
export const readPurpose = purposeBinding.read;
export const savePurposeValue = purposeBinding.save;
export const clearPurposeValue = purposeBinding.clear;
