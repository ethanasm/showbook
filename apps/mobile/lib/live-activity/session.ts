/**
 * Keeps the Live Activity on this iPhone true to the show of the day and to
 * who is signed in. Nothing here imports native code, so it is tested in Node.
 */
import type { LiveActivityPlan } from '@showbook/shared';
import type { LiveActivityNative } from './native-types';

export type LiveState =
  | 'none'
  | 'on'
  /** It was there, and the person or iOS took it away. It doesn't come back by itself. */
  | 'closed'
  /** Live Activities are off for the app in the phone's settings. */
  | 'off';

export interface LiveNow {
  state: LiveState;
  /** The show it is about, also while it is closed or off. */
  plan: LiveActivityPlan | null;
  /** Kept on this phone: no details while it may be locked. Null until it is read. */
  hidden: boolean | null;
}

interface Store {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const SHOW_KEY = 'showbook.live.show';
const HIDDEN_KEY = 'showbook.live.hidden';

/** Only a button that says "Open tickets" goes on to the seller. */
export function liveLinks({ showId, plan }: LiveActivityPlan): { open: string; button: string } {
  const open = `showbook:///show/${showId}`;
  return { open, button: plan.button === 'Open tickets' ? `${open}?tickets=1` : open };
}

export function createLiveSession(native: LiveActivityNative, store: Store) {
  let now: LiveNow = { state: 'none', plan: null, hidden: null };
  let shown: string | null = null;
  let last: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();
  const set = (next: Partial<LiveNow>) => {
    now = { ...now, ...next };
    for (const listener of listeners) listener();
  };
  /** One at a time, or a slow start could land after a sign-out. */
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = last.then(run, run);
    last = next.catch(() => undefined);
    return next;
  };

  async function apply(plan: LiveActivityPlan | null, again: boolean): Promise<void> {
    // One that can't be cleared doesn't hold up the rest, and is still reported.
    const [cleared] = await Promise.allSettled([native.clearEnded()]);
    await place(plan, again);
    if (cleared.status === 'rejected') throw cleared.reason;
  }

  async function place(plan: LiveActivityPlan | null, again: boolean): Promise<void> {
    if (!plan) {
      shown = null;
      if (native.running()) {
        await native.end();
        // The person didn't close it: a corrected time may bring it back.
        await store.deleteItemAsync(SHOW_KEY);
      }
      set({ state: 'none', plan: null });
      return;
    }
    const before = await store.getItemAsync(SHOW_KEY);
    if (native.running() && before !== plan.showId) await native.end();
    const running = native.running();
    if (!running && before === plan.showId && !again) {
      shown = null;
      set({ state: 'closed', plan });
      return;
    }
    const says = JSON.stringify(plan);
    if (running && says === shown) return;
    const state = await native.show(plan.plan, liveLinks(plan), plan.staleAt);
    if (state === 'on') await store.setItemAsync(SHOW_KEY, plan.showId);
    shown = state === 'on' ? says : null;
    set({ state, plan });
  }

  return {
    now: () => now,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load(): Promise<void> {
      // A choice that can't be read may have been to hide.
      const hidden = (await store.getItemAsync(HIDDEN_KEY).catch(() => '1')) === '1';
      if (now.hidden === null) set({ hidden });
    },
    async setHidden(hidden: boolean): Promise<void> {
      set({ hidden });
      await store.setItemAsync(HIDDEN_KEY, hidden ? '1' : '0');
    },
    /** What should be there now. Null takes it away. */
    sync: (plan: LiveActivityPlan | null): Promise<void> => inTurn(() => apply(plan, false)),
    /** Puts back one that was closed. */
    again: (): Promise<void> => inTurn(() => apply(now.plan, true)),
    /** At sign-out: nothing of this person stays on the phone, and the next one starts fresh. */
    leave: (): Promise<void> =>
      inTurn(async () => {
        try {
          await apply(null, false).catch(() => apply(null, false));
        } finally {
          shown = null;
          set({ state: 'none', plan: null, hidden: false });
          await Promise.allSettled([store.deleteItemAsync(SHOW_KEY), store.deleteItemAsync(HIDDEN_KEY)]);
        }
      }),
  };
}

export type LiveSession = ReturnType<typeof createLiveSession>;
