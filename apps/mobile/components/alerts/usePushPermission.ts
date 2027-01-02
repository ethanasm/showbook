/**
 * Whether iOS lets Showbook notify on this device, and a way to change that.
 * `unavailable` in a build without notifications. Looks again whenever the app
 * comes back, because iOS Settings is where a "no" is undone.
 */
import React from 'react';
import { AppState, Linking } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { pushNative } from '@/lib/push/native';
import { installationId, registerPhone } from '@/lib/push/session';
import { trpc } from '@/lib/trpc';

export type PushPermission = 'unavailable' | 'checking' | 'granted' | 'denied' | 'undetermined';

export function usePushPermission(): { permission: PushPermission; allow: () => Promise<void> } {
  const utils = trpc.useUtils();
  const [permission, setPermission] = React.useState<PushPermission>(pushNative ? 'checking' : 'unavailable');
  const was = React.useRef<PushPermission>(permission);

  const look = React.useCallback(async () => {
    if (!pushNative) return;
    const now = await pushNative.permission();
    const turnedOn = now === 'granted' && was.current !== 'granted' && was.current !== 'checking';
    was.current = now;
    setPermission(now);
    if (!turnedOn) return;
    await registerPhone(
      pushNative,
      { register: (input) => utils.client.push.register.mutate(input) },
      await installationId(SecureStore, Crypto.randomUUID),
    );
    await Promise.all([utils.alerts.get.invalidate(), utils.sales.forShow.invalidate()]);
  }, [utils]);

  React.useEffect(() => {
    void look().catch(() => undefined);
    const watching = AppState.addEventListener('change', (state) => {
      if (state === 'active') void look().catch(() => undefined);
    });
    return () => watching.remove();
  }, [look]);

  const allow = async () => {
    if (!pushNative) return;
    if (permission === 'undetermined' && (await pushNative.ask())) return look();
    await Linking.openSettings();
  };
  return { permission, allow };
}
