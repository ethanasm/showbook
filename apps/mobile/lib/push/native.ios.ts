import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import type { PushNative } from './native-types';

// Also while the app is open. The default shows nothing then.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Apple can leave this unanswered without a connection. A late answer still arrives through `onAddress`. */
const ADDRESS_MS = 15_000;

/** What the app was last told, and how many times it is asking right now. */
let known: string | null = null;
let asking = 0;

export const pushNative: PushNative | null = {
  async permission() {
    const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
    return granted ? 'granted' : canAskAgain ? 'undetermined' : 'denied';
  },
  ask: async () => (await Notifications.requestPermissionsAsync()).granted,
  async address() {
    asking += 1;
    known = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return (known = await Promise.race([
        Notifications.getDevicePushTokenAsync().then((t) => String(t.data), () => null),
        new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ADDRESS_MS))),
      ]));
    } finally {
      clearTimeout(timer);
      asking -= 1;
    }
  },
  // A TestFlight or App Store install carries no provisioning profile, so its
  // environment reads as null. So does the simulator's, which is a test build.
  async sandbox() {
    const [environment, release] = await Promise.all([
      Application.getIosPushNotificationServiceEnvironmentAsync(),
      Application.getIosApplicationReleaseTypeAsync(),
    ]);
    return environment === 'development' || release === Application.ApplicationReleaseType.SIMULATOR;
  },
  onAddress(listener) {
    const subscription = Notifications.addPushTokenListener(({ data }) => {
      // Asking for the address fires this too, and hands it over itself unless
      // it came too late.
      if (asking > 0 || known === String(data)) return;
      known = String(data);
      listener(known);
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
