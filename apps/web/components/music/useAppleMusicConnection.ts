"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { APPLE_MUSIC_CONNECTED_KEY } from "@/lib/musickit";

const POPUP_BLOCKED = "Please allow popups for this site to connect Apple Music.";

/**
 * The Apple Music counterpart of `useSpotifyConnection`: run an action now if
 * the account is connected, otherwise open the modal and run it once
 * connecting has worked.
 *
 * The connect window reports nothing itself. When it signals success or
 * closes, this asks the server whether the account is connected.
 */
export function useAppleMusicConnection() {
  const utils = trpc.useUtils();
  const status = trpc.appleMusic.connectionStatus.useQuery(undefined, {
    staleTime: 60_000,
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingAction = useRef<(() => void | Promise<void>) | null>(null);
  const checking = useRef(false);
  const stopWaiting = useRef<(() => void) | null>(null);

  useEffect(() => () => stopWaiting.current?.(), []);

  const check = useCallback(async () => {
    stopWaiting.current?.();
    await utils.appleMusic.connectionStatus.invalidate();
    const now = await utils.appleMusic.connectionStatus.fetch().catch(() => null);
    if (!now?.connected) {
      setError("Apple Music wasn't connected. Try again when you're ready.");
      return;
    }
    setError(null);
    setModalOpen(false);
    const action = pendingAction.current;
    pendingAction.current = null;
    await action?.();
  }, [utils]);

  const startConnect = useCallback(() => {
    setError(null);
    stopWaiting.current?.();
    const popup = window.open(
      "/connect/apple-music",
      "apple-music-connect",
      "width=500,height=700,popup=yes",
    );
    if (!popup) {
      setError(POPUP_BLOCKED);
      return;
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === APPLE_MUSIC_CONNECTED_KEY && e.newValue) void check();
    };
    const closed = window.setInterval(() => {
      if (popup.closed) void check();
    }, 500);
    window.addEventListener("storage", onStorage);
    stopWaiting.current = () => {
      window.clearInterval(closed);
      window.removeEventListener("storage", onStorage);
      stopWaiting.current = null;
    };
  }, [check]);

  /** Connect from a button that has its own place on the page (no modal). */
  const connectThen = useCallback(
    (action: () => void | Promise<void>) => {
      pendingAction.current = action;
      startConnect();
    },
    [startConnect],
  );

  const requireConnection = useCallback(
    async (action: () => void | Promise<void>) => {
      let now = status.data;
      if (!now) {
        // A tap can come before the page knows whether the account is connected.
        // One is enough, however many come while it finds out.
        if (checking.current) return;
        checking.current = true;
        try {
          now = await utils.appleMusic.connectionStatus.fetch().catch(() => undefined);
        } finally {
          checking.current = false;
        }
      }
      // Still unknown: let the server say, rather than ask to connect again.
      if (!now || now.connected) {
        await action();
        return;
      }
      pendingAction.current = action;
      setError(null);
      setModalOpen(true);
    },
    [status.data, utils],
  );

  const closeModal = useCallback(() => {
    stopWaiting.current?.();
    pendingAction.current = null;
    setModalOpen(false);
    setError(null);
  }, []);

  return {
    connected: status.data?.connected === true,
    requireConnection,
    connectThen,
    modalOpen,
    closeModal,
    startConnect,
    error,
  };
}
