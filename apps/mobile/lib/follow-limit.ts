/**
 * A follow the plan has no room for. Whoever asked for it, on any screen, the
 * same sheet (`components/alerts/FollowLimitSheet.tsx`, at the root) asks which
 * one gives way and sends the follow again with it.
 */

import { useEffect, useId, useSyncExternalStore } from 'react';
import { followLimitOf, type FollowLimitFacts } from '@showbook/shared';
import { cacheSession } from './cache/db';

export interface FollowLimitRequest {
  limit: FollowLimitFacts;
  /** The same follow again, with what it takes the place of. */
  retry: (replacing: string) => Promise<unknown>;
  /** True once it was followed, false when they kept what they had. */
  done: (switched: boolean) => void;
  /** Whose tap it was. */
  session: number;
}

let current: FollowLimitRequest | null = null;
const listeners = new Set<() => void>();

function set(next: FollowLimitRequest | null): void {
  current = next;
  for (const listener of listeners) listener();
}

/**
 * For the `catch` of any follow. Null when it failed for another reason, which
 * the screen then explains itself.
 */
export async function askFollowLimit(
  err: unknown,
  follow: (replacing: string) => Promise<unknown>,
): Promise<boolean | null> {
  const limit = followLimitOf(err);
  if (!limit) return null;
  current?.done(false);
  return new Promise((resolve) => {
    set({ limit, retry: follow, done: resolve, session: cacheSession() });
  });
}

/** Ends the question: switched, kept, or asked again because it changed meanwhile. */
export function answerFollowLimit(answer: boolean | FollowLimitFacts): void {
  if (!current) return;
  if (typeof answer === 'object') {
    set({ ...current, limit: answer });
    return;
  }
  const { done } = current;
  set(null);
  done(answer);
}

/** Sends the follow again. Not once they have signed out: it would be the next person's. */
export async function replaceFollow(replacing: string): Promise<'switched' | 'asked again' | 'failed'> {
  const request = current;
  if (!request || request.session !== cacheSession()) {
    answerFollowLimit(false);
    return 'failed';
  }
  try {
    await request.retry(replacing);
  } catch (err) {
    const limit = followLimitOf(err);
    if (!limit) return 'failed';
    if (current === request) answerFollowLimit(limit);
    return 'asked again';
  }
  if (current === request) answerFollowLimit(true);
  return 'switched';
}

const hosts: string[] = [];

/**
 * The question, for the newest sheet that can ask it. iOS can't open a sheet
 * from under a modal screen or another sheet, so those have their own.
 */
export function useFollowLimit(): FollowLimitRequest | null {
  const id = useId();
  useEffect(() => {
    hosts.push(id);
    return () => {
      const asking = hosts.at(-1) === id;
      hosts.splice(hosts.indexOf(id), 1);
      // Closed with the question still open: they keep what they had.
      if (asking) answerFollowLimit(false);
    };
  }, [id]);
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (hosts.at(-1) === id ? current : null),
    () => null,
  );
}
