/**
 * Whether iOS lets Showbook notify on this device, and a way to change that.
 * `unavailable` in a build without notifications; `unregistered` when iOS said
 * yes but our server doesn't know the device yet. Looks again whenever the app
 * comes back, because iOS Settings is where a "no" is undone.
 */
import React from 'react';
import { AppState, Linking } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { pushNative } from '@/lib/push/native';
import { installationId, registerPhone } from '@/lib/push/session';
import { reportClientEvent } from '@/lib/telemetry';
import { trpc } from '@/lib/trpc';

export type PushPermission = 'unavailable' | 'checking' | 'granted' | 'unregistered' | 'denied' | 'undetermined';

export function usePushPermission(): { permission: PushPermission; allow: () => Promise<void> } {
  const utils = trpc.useUtils();
  const [permission, setPermission] = React.useState<PushPermission>(pushNative ? 'checking' : 'unavailable');
  /** Until the server has it from here: what the start of the app sent may not have arrived. */
  const unregistered = React.useRef(true);

  const look = React.useCallback(async () => {
    if (!pushNative) return;
    const now = await pushNative.permission();
    if (now !== 'granted') unregistered.current = true;
    if (now !== 'granted' || !unregistered.current) return setPermission(now);
    try {
      await registerPhone(
        pushNative,
        { register: (input) => utils.client.push.register.mutate(input) },
        await installationId(SecureStore, Crypto.randomUUID),
      );
    } catch (err) {
      reportClientEvent({ event: 'push.register_failed', level: 'warn', message: err instanceof Error ? err.name : 'unknown' });
      return setPermission('unregistered');
    }
    unregistered.current = false;
    setPermission('granted');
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
    if (permission === 'denied') return Linking.openSettings();
    if (permission === 'undetermined') await pushNative.ask();
    await look();
  };
  return { permission, allow: () => allow().catch(() => undefined) };
}
