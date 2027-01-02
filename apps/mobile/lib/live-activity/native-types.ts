import type { LivePlan } from '@showbook/shared';

/** What the app needs from iOS for a Live Activity. Implemented in `native.ios.tsx`. */
export interface LiveActivityNative {
  /** Whether one is on the phone now. */
  running(): boolean;
  /**
   * Starts one, or updates the one there. `links` are where a tap on it and on
   * its button lead; a running one keeps its first `open`. 'off' when the person
   * turned Live Activities off for the app in Settings.
   */
  show(plan: LivePlan, links: { open: string; button: string }, staleAt: number | null): Promise<'on' | 'off'>;
  /** Takes it away at once. */
  end(): Promise<void>;
  /** iOS ends one after eight hours and can keep showing it for four more. Takes those away. */
  clearEnded(): Promise<void>;
}
