/**
 * Client side of the per-user feature switches (Gmail import and the music
 * services).
 *
 * An admin sets Gmail and Spotify per user, and each user can turn Spotify
 * and Apple Music off for themselves (`packages/api/src/user-access.ts`). The
 * server refuses a gated call from an account without the switch. The UI
 * gates the music services: their entry points are hidden without the switch so
 * nobody is offered something that will be refused. Gmail entry points are
 * not hidden; the Gmail values here are for reading the refusal. No caller
 * should treat these values as a security check.
 *
 * `useAccountAccess` (lib/useAccountAccess.ts) is the hook over this. Web
 * has the same helpers in `apps/web/lib/account-access.ts`; keep the copy
 * in sync.
 *
 * Pure (no RN/Expo imports) so it runs under node:test.
 */

export type MusicService = 'spotify' | 'appleMusic';
export type AccessFeature = 'gmail' | MusicService;

export const MUSIC_SERVICES: readonly MusicService[] = ['spotify', 'appleMusic'];

export const MUSIC_SERVICE_NAME: Record<MusicService, string> = {
  spotify: 'Spotify',
  appleMusic: 'Apple Music',
};

/** Each service's own screen. */
export const MUSIC_SERVICE_ROUTE = {
  spotify: '/integrations/spotify',
  appleMusic: '/integrations/apple-music',
} as const satisfies Record<MusicService, string>;

export interface AccountAccess {
  gmail: boolean;
  spotify: boolean;
  appleMusic: boolean;
  /**
   * False until `account.access` has answered or a cached answer was read
   * from disk. Every flag is false then.
   */
  loaded: boolean;
  /**
   * True when `account.access` failed and there is no answer to fall back
   * on, cached or live. Set by `useAccountAccess`; the gate shows a retry
   * instead of waiting on a request that is not coming.
   */
  failed?: boolean;
}

/**
 * Access before the query answers and when nothing is cached (first launch
 * offline): nothing is offered.
 */
export const NO_ACCESS: AccountAccess = {
  gmail: false,
  spotify: false,
  appleMusic: false,
  loaded: false,
};

/** Apple Music's own search, which needs no account or key. */
export function appleMusicSearchUrl(term: string): string {
  return `https://music.apple.com/search?term=${encodeURIComponent(term)}`;
}

/**
 * The one line shown where a flow was reached without the switch. The Gmail
 * line is only the text for the `not_enabled` OAuth reason; the Gmail UI
 * is not gated.
 */
export const FEATURE_OFF_COPY: Record<AccessFeature, string> = {
  gmail: 'Gmail import is not turned on for this account.',
  // Unnamed on purpose: an account without Spotify never sees the word.
  spotify: "This isn't available on this account.",
  appleMusic: "Apple Music isn't available on this account.",
};

/**
 * The reason the OAuth start and callback routes answer when the switch is
 * off (`MOBILE_ERROR_REASONS` / `POPUP_ERROR_REASONS` on the web side).
 */
export const NOT_ENABLED_REASON = 'not_enabled';

/**
 * Read an `account.access` payload, live or from the offline cache.
 * Anything that is not an explicit `true` is off, so a missing or
 * malformed answer hides the entry points.
 */
export function resolveAccountAccess(data: unknown): AccountAccess {
  if (!data || typeof data !== 'object') return NO_ACCESS;
  const d = data as { gmail?: unknown; spotify?: unknown; appleMusic?: unknown };
  return {
    gmail: d.gmail === true,
    spotify: d.spotify === true,
    appleMusic: d.appleMusic === true,
    loaded: true,
  };
}

/** The music services this account may use, in display order. */
export function enabledMusicServices(access: Pick<AccountAccess, MusicService>): MusicService[] {
  return MUSIC_SERVICES.filter((service) => access[service]);
}

/** "Spotify", "Apple Music" or "Spotify or Apple Music"; "" when neither. */
export function musicServiceList(services: readonly MusicService[]): string {
  return services.map((service) => MUSIC_SERVICE_NAME[service]).join(' or ');
}

/**
 * True for the tRPC FORBIDDEN an account without the switch gets from a
 * gated call. The admin-only FORBIDDEN is not one of these, so the message
 * is checked as well as the code.
 */
export function isFeatureOffError(err: unknown, feature: AccessFeature): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { data?: unknown; message?: unknown };
  const code =
    e.data && typeof e.data === 'object'
      ? (e.data as { code?: unknown }).code
      : undefined;
  if (code !== 'FORBIDDEN') return false;
  const needle = {
    gmail: 'gmail import is not enabled',
    spotify: 'spotify is not enabled',
    appleMusic: 'apple music is not enabled',
  }[feature];
  return typeof e.message === 'string' && e.message.toLowerCase().includes(needle);
}

/**
 * Text for a failed gated call: the switch line when the account lacks the
 * switch, otherwise the error's own message.
 */
export function featureErrorText(err: unknown, feature: AccessFeature): string {
  if (isFeatureOffError(err, feature)) return FEATURE_OFF_COPY[feature];
  return err instanceof Error ? err.message : String(err ?? 'Failed');
}

/** Keep the rows of `items` whose feature (if any) is switched on. */
export function withAccess<T>(
  items: readonly T[],
  access: Pick<AccountAccess, AccessFeature>,
  featureOf: (item: T) => AccessFeature | null,
): T[] {
  return items.filter((item) => {
    const feature = featureOf(item);
    return feature === null || access[feature];
  });
}

export type FeatureGateState = 'on' | 'off' | 'loading' | 'offline' | 'error';

/** The line the gate shows when the switch could not be read. */
export const FEATURE_CHECK_FAILED_COPY = "Couldn't check this account. Try again.";

/**
 * `useAccountAccess`'s result from the query's state. `failed` is only
 * true when there is no answer at all: a failed refetch over a cached
 * answer keeps showing the cached one.
 */
export function accessFromQuery(query: { data: unknown; isError: boolean }): AccountAccess {
  const access = resolveAccountAccess(query.data);
  return access.loaded || !query.isError ? access : { ...access, failed: true };
}

/**
 * What a screen reached by a direct route (a music service's screen)
 * renders:
 *  - `on`: the flow.
 *  - `off`: the answer is known and the switch is off. One neutral line.
 *  - `offline`: no answer cached and no connection to ask. The flow needs a
 *    connection anyway, so the screen shows its own offline state, which
 *    has no connect or import control on it. Never for Spotify, which isn't
 *    named to an account that may not have it: that is an `error`.
 *  - `error`: asked, and the request failed with nothing cached.
 *    One line and a retry; without this the gate would spin forever.
 *  - `loading`: asking.
 */
export function featureGateState(
  access: AccountAccess,
  feature: AccessFeature,
  online: boolean,
): FeatureGateState {
  if (access[feature]) return 'on';
  if (access.loaded) return 'off';
  if (!online) return feature === 'spotify' ? 'error' : 'offline';
  return access.failed ? 'error' : 'loading';
}

export type SpotifyRedirectResult =
  /** `claim` goes to `spotify.finishMobileConnect`; absent when the server already stored the connection. */
  | { status: 'ok'; claim: string | null }
  | { status: 'error'; reason: string };

/**
 * Parse the `showbook://spotify/connected?status=…` URL the Spotify
 * callback redirects to. Null when the URL carries no status, which the
 * caller treats like the old behaviour (re-read the connection status).
 */
export function parseSpotifyRedirect(url: string | null | undefined): SpotifyRedirectResult | null {
  if (!url) return null;
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return null;
  const params = new URLSearchParams(url.slice(queryStart + 1));
  const status = params.get('status');
  if (status === 'ok') return { status: 'ok', claim: params.get('claim') };
  if (status === 'error') {
    return { status: 'error', reason: params.get('reason') ?? 'unknown' };
  }
  return null;
}

/** User-facing line for a Spotify connect that came back with an error. */
export function describeSpotifyRedirectError(reason: string): string {
  switch (reason) {
    case NOT_ENABLED_REASON:
      return FEATURE_OFF_COPY.spotify;
    case 'access_denied':
      return 'Spotify connection canceled.';
    default:
      return 'Spotify connection failed. Try again.';
  }
}
