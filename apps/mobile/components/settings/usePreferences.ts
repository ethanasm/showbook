/**
 * The server-synced preferences on Me. Web's Settings page writes the same
 * fields, so a choice follows the account.
 *
 * Writes go through the offline outbox (`preferences.update`), so a change
 * made without a connection is kept and sent on reconnect.
 */

import React from 'react';
import { useAuth } from '@/lib/auth';
import { getCacheOutbox } from '@/lib/cache';
import { useFeedback } from '@/lib/feedback';
import type { SetlistSpoilers } from '@/lib/me-settings';
import { runOptimisticMutation, wasRefused } from '@/lib/mutations';
import { trpc } from '@/lib/trpc';

export interface PreferencePatch {
  compactMode?: boolean;
  emailNotifications?: boolean;
  setlistSpoilers?: SetlistSpoilers;
}

export function usePreferences(): {
  values: Required<PreferencePatch>;
  /** False until the saved values are known, so a control can't undo them. */
  ready: boolean;
  update: (patch: PreferencePatch) => Promise<void>;
} {
  const { token } = useAuth();
  const utils = trpc.useUtils();
  const { showToast } = useFeedback();
  const query = trpc.preferences.get.useQuery(undefined, { enabled: Boolean(token) });
  const saved = query.data?.preferences;
  // Writes go out one at a time, in the order they were tapped, so two quick
  // changes both land and the last one wins.
  const queue = React.useRef<Promise<void>>(Promise.resolve());

  const patchCache = (patch: PreferencePatch): void => {
    utils.preferences.get.setData(undefined, (prev) =>
      prev ? { ...prev, preferences: { ...prev.preferences, ...patch } } : prev,
    );
  };

  const save = async (patch: PreferencePatch): Promise<void> => {
    try {
      await runOptimisticMutation({
        mutation: 'preferences.update',
        input: patch,
        outbox: getCacheOutbox(),
        call: (input) => utils.client.preferences.update.mutate(input),
        dropOnFailure: wasRefused,
      });
    } catch (err) {
      // Otherwise the write is in the outbox and goes out on reconnect, so
      // the choice stays on screen.
      if (!wasRefused(err)) return;
      showToast({ kind: 'error', text: "Couldn't save that. Please try again." });
      await utils.preferences.get.invalidate();
    }
  };

  const update = (patch: PreferencePatch): Promise<void> => {
    patchCache(patch);
    queue.current = queue.current.then(() => save(patch));
    return queue.current;
  };

  return {
    values: {
      compactMode: saved?.compactMode ?? false,
      emailNotifications: saved?.emailNotifications ?? true,
      setlistSpoilers: saved?.setlistSpoilers ?? 'style_default',
    },
    ready: saved !== undefined,
    update,
  };
}
