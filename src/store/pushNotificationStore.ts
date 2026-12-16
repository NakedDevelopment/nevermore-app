import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createUserScopedPersist } from './userScopedPersist';

export const PUSH_NOTIFICATION_STORAGE_KEY = 'push-notification-storage';

const pushPersist = createUserScopedPersist({
  legacyKey: PUSH_NOTIFICATION_STORAGE_KEY,
  storage: {
    getItem: (key) => AsyncStorage.getItem(key),
    setItem: (key, value) => AsyncStorage.setItem(key, value),
    removeItem: (key) => AsyncStorage.removeItem(key),
  },
});

const signedOutPush = {
  optInScreenCompleted: false,
  notificationsEnabled: false,
  optedInAt: null as string | null,
  deliveryHour: null as number | null,
  deliveryMinute: null as number | null,
  nextMessageDay: 1,
  scheduledNotificationIds: [] as string[],
};

interface PushNotificationState {
  optInScreenCompleted: boolean;
  notificationsEnabled: boolean;
  optedInAt: string | null;
  deliveryHour: number | null;
  deliveryMinute: number | null;
  nextMessageDay: number;
  scheduledNotificationIds: string[];
  setOptInScreenCompleted: (value: boolean) => void;
  setNotificationsEnabled: (value: boolean) => void;
  recordOptIn: (iso: string, hour: number, minute: number) => void;
  setNextMessageDay: (day: number) => void;
  setScheduledNotificationIds: (ids: string[]) => void;
  resetPushNotificationState: () => void;
}

export const usePushNotificationStore = create<PushNotificationState>()(
  persist(
    (set) => ({
      optInScreenCompleted: false,
      notificationsEnabled: false,
      optedInAt: null,
      deliveryHour: null,
      deliveryMinute: null,
      nextMessageDay: 1,
      scheduledNotificationIds: [],

      setOptInScreenCompleted: (value) => set({ optInScreenCompleted: value }),
      setNotificationsEnabled: (value) => set({ notificationsEnabled: value }),
      recordOptIn: (iso, hour, minute) =>
        set({
          optedInAt: iso,
          deliveryHour: hour,
          deliveryMinute: minute,
          nextMessageDay: 1,
        }),
      setNextMessageDay: (day) => set({ nextMessageDay: day }),
      setScheduledNotificationIds: (ids) => set({ scheduledNotificationIds: ids }),
      resetPushNotificationState: () =>
        set({
          optInScreenCompleted: false,
          notificationsEnabled: false,
          optedInAt: null,
          deliveryHour: null,
          deliveryMinute: null,
          nextMessageDay: 1,
          scheduledNotificationIds: [],
        }),
    }),
    {
      name: PUSH_NOTIFICATION_STORAGE_KEY,
      storage: createJSONStorage(() => pushPersist.storage),
      skipHydration: true,
    }
  )
);

export async function bindPushNotificationsToUser(userId: string | null): Promise<void> {
  await pushPersist.bind(userId, {
    resetLocal: () => {
      usePushNotificationStore.setState(signedOutPush);
    },
    rehydrate: () => usePushNotificationStore.persist.rehydrate(),
  });
}

export async function forgetPushNotifications(userId: string): Promise<void> {
  await pushPersist.forget(userId);
}