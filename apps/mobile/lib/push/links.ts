/** Where a tapped notification leads, and whether the app can go there yet. */

const PAGE = /^\/(?:show|notice)\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type PushPath = `/show/${string}` | `/notice/${string}` | '/discover?tab=new';

/** The show or the news a notification is about. Anything else in a payload opens nothing. */
export function pathFrom(payload: unknown): PushPath | null {
  const url = (payload as { url?: unknown } | null | undefined)?.url;
  return typeof url === 'string' && (url === '/discover?tab=new' || PAGE.test(url)) ? (url as PushPath) : null;
}

/**
 * Signed out or still being set up, the link is kept until the app is on one of
 * its own screens: a screen opened during start-up is replaced by the start
 * screen's redirect. If someone else signs in, the server doesn't know the show
 * and the screen says so without naming it.
 */
export function canOpen(signedIn: boolean, segments: readonly string[]): boolean {
  return signedIn && segments.length > 0 && segments[0] !== '(auth)';
}
