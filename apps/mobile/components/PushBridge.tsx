/**
 * Notifications: registers the phone for whoever is signed in, and opens the
 * page a tapped notification is about. Renders nothing, and does nothing in a
 * build without the native code (`lib/push/native.ts`).
 */
import React from 'react';
import * as Crypto from 'expo-crypto';
import { useRouter, useSegments } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '@/lib/auth';
import { API_URL } from '@/lib/env';
import { canOpen, pathFrom, type PushPath } from '@/lib/push/links';
import { pushNative } from '@/lib/push/native';
import type { PushNative } from '@/lib/push/native-types';
import { forgetPhone, installationId, registerPhone } from '@/lib/push/session';
import { reportClientEvent } from '@/lib/telemetry';
import { trpc } from '@/lib/trpc';

export function PushBridge(): React.JSX.Element | null {
  return pushNative ? <ActivePushBridge native={pushNative} /> : null;
}

const phoneId = () => installationId(SecureStore, Crypto.randomUUID);

function ActivePushBridge({ native }: { native: PushNative }): null {
  const { user, token, isFirstRun } = useAuth();
  const { client } = trpc.useUtils();
  const router = useRouter();
  const userId = user?.id ?? null;
  const [link, setLink] = React.useState<PushPath | null>(null);

  const last = React.useRef<{ userId: string; token: string } | null>(null);
  React.useEffect(() => {
    const before = last.current;
    last.current = userId && token ? { userId, token } : null;
    if (before && !userId) {
      void phoneId().then((id) => forgetPhone(native, { apiUrl: API_URL, token: before.token, installationId: id }));
    }
  }, [native, token, userId]);

  // After set-up, so Apple's question doesn't land on top of it.
  const ready = userId !== null && !isFirstRun;
  React.useEffect(() => {
    if (!ready) return;
    let signedIn = true;
    const register = async () => {
      const id = await phoneId();
      await registerPhone(native, { register: (input) => client.push.register.mutate(input) }, id, () => signedIn);
    };
    const failed = (err: unknown) =>
      reportClientEvent({ event: 'push.register_failed', level: 'warn', message: err instanceof Error ? err.name : 'unknown' });
    register().catch(failed);
    const stop = native.onAddress(() => void register().catch(failed));
    return () => {
      signedIn = false;
      stop();
    };
  }, [client, native, ready, userId]);

  React.useEffect(() => native.onOpened((payload) => setLink(pathFrom(payload))), [native]);

  const open = canOpen(userId !== null, useSegments());
  React.useEffect(() => {
    if (!link || !open) return;
    setLink(null);
    router.push(link);
  }, [link, open, router]);

  return null;
}
