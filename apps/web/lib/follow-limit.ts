import { useSyncExternalStore } from "react";
import { followLimitOf, type FollowLimitFacts } from "@showbook/shared";

/**
 * A follow the plan has no room for. Whoever asked for it, on any page, the
 * same dialog (`FollowLimitDialog`) asks which one gives way and sends the
 * follow again with it.
 */
export interface FollowLimitRequest {
  limit: FollowLimitFacts;
  /** The same follow again, with what it takes the place of. */
  retry: (replacing: string) => Promise<unknown>;
  onKept?: () => void;
}

let open: FollowLimitRequest | null = null;
const listeners = new Set<() => void>();

function set(next: FollowLimitRequest | null): void {
  open = next;
  for (const listener of listeners) listener();
}

export const askFollowLimit = (request: FollowLimitRequest): void => set(request);
export const closeFollowLimit = (): void => set(null);

export function useFollowLimit(): FollowLimitRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => null,
  );
}

/** For a follow sent outside `useMutation`: false when they kept what they had. */
export async function followOrChoose(follow: (replacing?: string) => Promise<unknown>): Promise<boolean> {
  try {
    await follow();
    return true;
  } catch (err) {
    const limit = followLimitOf(err);
    if (!limit) throw err;
    return new Promise((resolve) => {
      askFollowLimit({
        limit,
        retry: async (replacing) => {
          await follow(replacing);
          resolve(true);
        },
        onKept: () => resolve(false),
      });
    });
  }
}
