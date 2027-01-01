/** Where a tapped notification leads, and whether the app can go there yet. */

const SHOW = /^\/show\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The show a notification names. Anything else in a payload opens nothing. */
export function showPathFrom(payload: unknown): `/show/${string}` | null {
  const url = (payload as { url?: unknown } | null | undefined)?.url;
  return typeof url === 'string' && SHOW.test(url) ? (url as `/show/${string}`) : null;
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
