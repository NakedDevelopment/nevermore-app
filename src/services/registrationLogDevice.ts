import AsyncStorage from '@react-native-async-storage/async-storage';
import { createRegistrationLog } from './registrationLog';

export const deviceRegistrationLog = createRegistrationLog({
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
});
