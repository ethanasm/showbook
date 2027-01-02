export const ShowState = {
  PAST: 'past',
  TICKETED: 'ticketed',
  WATCHING: 'watching',
} as const;
export type ShowState = (typeof ShowState)[keyof typeof ShowState];

/**
 * The one set of words for a show's status, on every screen of both apps.
 * The stored values stay `watching` / `ticketed` / `past`.
 */
export const SHOW_STATE_LABELS: Record<ShowState, string> = {
  watching: 'Watching',
  ticketed: 'Have tickets',
  past: 'Went',
};

/** The matching verbs, for the buttons and menu items that set a status. */
export const SHOW_STATE_ACTIONS: Record<ShowState, string> = {
  watching: 'Watch',
  ticketed: 'I have tickets',
  past: 'I went',
};
