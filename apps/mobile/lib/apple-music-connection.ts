/**
 * Connecting Apple Music from the app. Apple's sign-in runs on our web page
 * (`/connect/apple-music`), opened in the phone's own browser because Apple's
 * window needs a real one. The page comes back through
 * `showbook://apple-music/connected`, whose route
 * (`app/apple-music/connected.tsx`) stores the connection. This hook then sees
 * `connected` flip and carries on with what the user was doing.
 *
 * Same shape as `useSpotifyConnection`. Web mirror:
 * `apps/web/components/music/useAppleMusicConnection.ts`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import { featureErrorText } from './account-access';
import { API_URL } from './env';
import { trpc } from './trpc';

export function useAppleMusicConnection() {
  const status = trpc.appleMusic.connectionStatus.useQuery();
  const start = trpc.appleMusic.startMobileConnect.useMutation();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingActionRef = useRef<(() => void | Promise<void>) | null>(null);

  const connected = status.data?.connected === true;

  useEffect(() => {
    if (!connected) return;
    const action = pendingActionRef.current;
    pendingActionRef.current = null;
    setSheetOpen(false);
    if (action) void action();
  }, [connected]);

  const { mutateAsync: requestTicket } = start;
  const startConnect = useCallback(async () => {
    setError(null);
    if (!API_URL) {
      setError('API URL not configured. Reinstall the app and try again.');
      return;
    }
    try {
      const { ticket } = await requestTicket();
      // After the `#`, so the ticket never reaches a server log.
      await Linking.openURL(
        `${API_URL}/connect/apple-music#ticket=${encodeURIComponent(ticket)}`,
      );
    } catch (err) {
      setError(featureErrorText(err, 'appleMusic'));
    }
  }, [requestTicket]);

  const requireConnection = useCallback(
    async (action: () => void | Promise<void>) => {
      if (connected) {
        await action();
        return;
      }
      pendingActionRef.current = action;
      setSheetOpen(true);
    },
    [connected],
  );

  const closeSheet = useCallback(() => {
    pendingActionRef.current = null;
    setSheetOpen(false);
    setError(null);
  }, []);

  return {
    status: (!status.data ? 'loading' : connected ? 'connected' : 'disconnected') as
      | 'loading'
      | 'connected'
      | 'disconnected',
    requireConnection,
    sheetOpen,
    closeSheet,
    startConnect,
    busy: start.isPending,
    error,
  };
}
