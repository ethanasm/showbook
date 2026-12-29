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
import { runOptimisticMutation } from '@/lib/mutations';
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
  const [pending, setPending] = React.useState(false);

  const update = async (patch: PreferencePatch): Promise<void> => {
    if (pending) return;
    const patchCache = (): void => {
      utils.preferences.get.setData(undefined, (prev) =>
        prev ? { ...prev, preferences: { ...prev.preferences, ...patch } } : prev,
      );
    };
    setPending(true);
    try {
      await runOptimisticMutation({
        mutation: 'preferences.update',
        input: patch,
        outbox: getCacheOutbox(),
        call: (input) => utils.client.preferences.update.mutate(input),
        optimistic: {
          snapshot: () => utils.preferences.get.getData(),
          apply: patchCache,
          rollback: (snapshot) => utils.preferences.get.setData(undefined, snapshot),
        },
        // The mutation answers with the saved row, so there is nothing to refetch.
        reconcile: (result) =>
          utils.preferences.get.setData(undefined, (prev) =>
            prev ? { ...prev, preferences: result } : prev,
          ),
      });
    } catch (err) {
      const status =
        (err as { data?: { httpStatus?: number } } | null | undefined)?.data?.httpStatus ?? 0;
      if (status === 0 || status >= 500) {
        // The write is in the outbox and goes out on reconnect. The runner
        // rolled the cache back before throwing, so show the choice again.
        patchCache();
      } else {
        showToast({ kind: 'error', text: "Couldn't save that. Please try again." });
      }
    } finally {
      setPending(false);
    }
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
