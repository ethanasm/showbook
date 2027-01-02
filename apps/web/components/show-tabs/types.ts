/**
 * Shared types for the 4-tab show-page redesign (2026-05-16 handoff).
 *
 * The tab key set is closed: `overview` / `setlist` / `media` / `notes`.
 * URL state lives in `?tab=…`; missing or unknown values fall back to
 * `overview`. Order is fixed across pre/post show so muscle memory
 * survives the lifecycle transition.
 */
export type ShowTabKey = 'overview' | 'setlist' | 'media' | 'notes';

export const SHOW_TAB_KEYS: readonly ShowTabKey[] = [
  'overview',
  'setlist',
  'media',
  'notes',
] as const;

export function parseShowTab(value: string | null | undefined): ShowTabKey {
  if (!value) return 'overview';
  return (SHOW_TAB_KEYS as readonly string[]).includes(value)
    ? (value as ShowTabKey)
    : 'overview';
}

/**
 * SI-05 — gate for the pre-show hype playlist. Hidden when the
 * prediction style can't anchor a 25-song high-confidence playlist
 * (`rotating`, `improvised`). Stable and theatrical predictions
 * pass through. Post-show shows always pass (the "I Heard" card is
 * sourced from the deterministic actual setlist, not the model).
 */
export function isHypePlaylistVisible(opts: {
  /** True when the show has already happened (state === 'past', or a
   *  ticketed show past 4 AM the morning after, see effectiveShowState). */
  isPast: boolean;
  /** The prediction's style, or `'stable'` when the query is empty. */
  setlistStyle: string;
  /** Whether the account has any music service on (`account.access`). Both
   *  playlist cards write to one, so neither shows without it. */
  musicEnabled: boolean;
}): boolean {
  if (!opts.musicEnabled) return false;
  if (opts.isPast) return true;
  return opts.setlistStyle !== 'rotating' && opts.setlistStyle !== 'improvised';
}
