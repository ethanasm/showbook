import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import type { PushNative } from './native-types';

// Also while the app is open. The default shows nothing then.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Apple can leave this unanswered without a connection. A late answer still arrives through `onAddress`. */
const ADDRESS_MS = 15_000;

export const pushNative: PushNative | null = {
  async permission() {
    const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
    return granted ? 'granted' : canAskAgain ? 'undetermined' : 'denied';
  },
  ask: async () => (await Notifications.requestPermissionsAsync()).granted,
  address: () =>
    Promise.race([
      Notifications.getDevicePushTokenAsync().then((t) => String(t.data), () => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ADDRESS_MS)),
    ]),
  sandbox: async () => (await Application.getIosPushNotificationServiceEnvironmentAsync()) !== 'production',
  onAddress(listener) {
    let last: string | null = null;
    const subscription = Notifications.addPushTokenListener(({ data }) => {
      // Asking for the address fires this too.
      const changed = last !== null && last !== String(data);
      last = String(data);
      if (changed) listener(last);
    });
    return () => subscription.remove();
  },
  onOpened(listener) {
    const opened = (response: Notifications.NotificationResponse) => {
      Notifications.clearLastNotificationResponse();
      const { trigger, content } = response.notification.request;
      listener(trigger && 'payload' in trigger ? trigger.payload : content.data);
    };
    const first = Notifications.getLastNotificationResponse();
    if (first) opened(first);
    const subscription = Notifications.addNotificationResponseReceivedListener(opened);
    return () => subscription.remove();
  },
  async forget() {
    await Promise.allSettled([Notifications.dismissAllNotificationsAsync(), Notifications.unregisterForNotificationsAsync()]);
  },
};
