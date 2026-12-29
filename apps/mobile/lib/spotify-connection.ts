/**
 * Mobile mirror of `apps/web/components/spotify/useSpotifyConnection.ts`.
 *
 * On mobile we don't have a popup window — `expo-web-browser` opens an
 * in-app auth session, the callback returns to the app with a sealed claim,
 * and the app hands that back over its own session to store the connection.
 *
 * Same `requireConnection(action)` API as the web hook so call sites in
 * Phase 3+ (Hype playlist, Save to Spotify, etc.) wrap their tap
 * handlers identically: if connected, run; otherwise present the sheet,
 * resume the action on success.
 */

import { useCallback, useRef, useState } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { trpc } from './trpc';
import { API_URL } from './env';
import {
  describeSpotifyRedirectError,
  featureErrorText,
  parseSpotifyRedirect,
} from './account-access';

export type SpotifyConnectionStatus =
  | { status: 'loading' }
  | { status: 'disconnected' }
  | {
      status: 'connected';
      displayName: string | null;
      product: string | null;
      spotifyUserId: string | null;
    };

export interface UseSpotifyConnectionOptions {
  onError?: (message: string) => void;
}

export function useSpotifyConnection(opts: UseSpotifyConnectionOptions = {}) {
  const utils = trpc.useUtils();
  const status = trpc.spotify.connectionStatus.useQuery();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingActionRef = useRef<(() => void | Promise<void>) | null>(null);
  const checking = useRef(false);

  /**
   * Open the OAuth in-app browser, wait for it to come back, finish the
   * connection, then re-resolve the status.
   */
  const startConnect = useCallback(async () => {
    if (!API_URL) {
      const msg = 'API URL not configured. Reinstall the app and try again.';
      setError(msg);
      opts.onError?.(msg);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      // The in-app browser has no Showbook session (sign-in is native), so
      // the server gives us a sealed ticket naming this account. The
      // callback returns to `showbook://spotify/connected` with a claim that
      // only this account can hand back.
      let ticket: string;
      try {
        ({ ticket } = await utils.client.spotify.startMobileConnect.mutate());
      } catch (err) {
        const msg = featureErrorText(err, 'spotify');
        setError(msg);
        opts.onError?.(msg);
        return;
      }
      const result = await WebBrowser.openAuthSessionAsync(
        `${API_URL}/api/spotify?mode=mobile&ticket=${encodeURIComponent(ticket)}`,
        'showbook://spotify/connected',
      );
      if (result.type === 'cancel' || result.type === 'dismiss') {
        // Treat dismiss as a soft cancel — the user may have completed
        // OAuth and just closed the sheet, so we still re-resolve the
        // status before bailing.
        await utils.spotify.connectionStatus.invalidate();
        const fresh = await utils.spotify.connectionStatus.fetch();
        if (!fresh.connected) {
          // Genuine cancel — the action stays pending for retry.
          return;
        }
      } else if (result.type !== 'success') {
        const msg = describeSpotifyRedirectError('unknown');
        setError(msg);
        opts.onError?.(msg);
        return;
      } else {
        // The callback also redirects here with `status=error&reason=…`
        // (denied consent, or `not_enabled` when the account's Spotify
        // switch is off). Say why instead of treating it as connected.
        const redirect = parseSpotifyRedirect(result.url);
        if (redirect?.status === 'error') {
          const msg = describeSpotifyRedirectError(redirect.reason);
          setError(msg);
          opts.onError?.(msg);
          return;
        }
        if (redirect?.claim) {
          try {
            await utils.client.spotify.finishMobileConnect.mutate({ claim: redirect.claim });
          } catch {
            const msg = describeSpotifyRedirectError('unknown');
            setError(msg);
            opts.onError?.(msg);
            return;
          }
        }
      }
      await utils.spotify.connectionStatus.invalidate();
      setSheetOpen(false);
      const action = pendingActionRef.current;
      pendingActionRef.current = null;
      if (action) {
        try {
          await action();
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Action failed';
          setError(msg);
          opts.onError?.(msg);
        }
      }
    } finally {
      setBusy(false);
    }
  }, [opts, utils]);

  const requireConnection = useCallback(
    async (action: () => void | Promise<void>) => {
      let data = status.data;
      if (!data) {
        // A tap can come before the app knows whether the account is connected.
        // One is enough, however many come while it finds out.
        if (checking.current) return;
        checking.current = true;
        try {
          data = await utils.spotify.connectionStatus.fetch().catch(() => undefined);
        } finally {
          checking.current = false;
        }
      }
      // Still unknown: let the server say, rather than ask to connect again.
      if (!data || data.connected) {
        await action();
        return;
      }
      pendingActionRef.current = action;
      setSheetOpen(true);
    },
    [status.data, utils],
  );

  const closeSheet = useCallback(() => {
    pendingActionRef.current = null;
    setSheetOpen(false);
    setError(null);
  }, []);

  const connection: SpotifyConnectionStatus = !status.data
    ? { status: 'loading' }
    : status.data.connected
      ? {
          status: 'connected',
          displayName: status.data.displayName ?? null,
          product: status.data.product ?? null,
          spotifyUserId: status.data.spotifyUserId ?? null,
        }
      : { status: 'disconnected' };

  return {
    connection,
    requireConnection,
    sheetOpen,
    closeSheet,
    startConnect,
    busy,
    error,
  };
}
