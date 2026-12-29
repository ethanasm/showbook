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
 * `useAccountAccess` (lib/useAccountAccess.ts) is the hook over this.
 */

export type MusicService = "spotify" | "appleMusic";
export type AccessFeature = "gmail" | MusicService;

export const MUSIC_SERVICES: readonly MusicService[] = ["spotify", "appleMusic"];

export const MUSIC_SERVICE_NAME: Record<MusicService, string> = {
  spotify: "Spotify",
  appleMusic: "Apple Music",
};

export interface AccountAccess {
  gmail: boolean;
  spotify: boolean;
  appleMusic: boolean;
  /** False until `account.access` has answered. Every flag is false then. */
  loaded: boolean;
}

/** Access before the query answers, and when it fails: nothing is offered. */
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
 * line has no caller on web (the Gmail UI is not gated); mobile uses it for
 * the `not_enabled` OAuth reason.
 */
export const FEATURE_OFF_COPY: Record<AccessFeature, string> = {
  gmail: "Gmail import is not turned on for this account.",
  // Unnamed on purpose: an account without Spotify never sees the word.
  spotify: "This isn't available on this account.",
  appleMusic: "Apple Music isn't available on this account.",
};

/**
 * The reason the OAuth start and callback routes answer when the switch is
 * off (`MOBILE_ERROR_REASONS` / `POPUP_ERROR_REASONS`).
 */
export const NOT_ENABLED_REASON = "not_enabled";

/**
 * Read an `account.access` payload. Anything that is not an explicit `true`
 * is off, so a missing or malformed answer hides the entry points.
 */
export function resolveAccountAccess(data: unknown): AccountAccess {
  if (!data || typeof data !== "object") return NO_ACCESS;
  const d = data as { gmail?: unknown; spotify?: unknown; appleMusic?: unknown };
  return {
    gmail: d.gmail === true,
    spotify: d.spotify === true,
    appleMusic: d.appleMusic === true,
    loaded: true,
  };
}

/** The music services this account may use, in display order. */
export function enabledMusicServices(
  access: Pick<AccountAccess, MusicService>,
): MusicService[] {
  return MUSIC_SERVICES.filter((service) => access[service]);
}

/** "Spotify", "Apple Music" or "Spotify or Apple Music"; "" when neither. */
export function musicServiceList(services: readonly MusicService[]): string {
  return services.map((service) => MUSIC_SERVICE_NAME[service]).join(" or ");
}

/** True when a popup or deep-link error payload carries `not_enabled`. */
export function isNotEnabledReason(reason: unknown): boolean {
  return reason === NOT_ENABLED_REASON;
}

/**
 * True for the tRPC FORBIDDEN (or the REST 403) an account without the
 * switch gets from a gated call. The admin-only FORBIDDEN is not one of
 * these, so the message is checked as well as the code.
 */
export function isFeatureOffError(err: unknown, feature: AccessFeature): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { data?: unknown; message?: unknown };
  const code =
    e.data && typeof e.data === "object"
      ? (e.data as { code?: unknown }).code
      : undefined;
  if (code !== "FORBIDDEN") return false;
  const needle = {
    gmail: "gmail import is not enabled",
    spotify: "spotify is not enabled",
    appleMusic: "apple music is not enabled",
  }[feature];
  return typeof e.message === "string" && e.message.toLowerCase().includes(needle);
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

/** "$0.42" for the admin Users panel. Sub-cent spend still shows as "$0.00". */
export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  return `$${safe.toFixed(2)}`;
}

/** "$0.42 of $2.00": today's spend against the per-user daily cap. */
export function formatSpendOfCap(spentUsd: number, capUsd: number): string {
  return `${formatUsd(spentUsd)} of ${formatUsd(capUsd)}`;
}

/** "3 of 5": accounts using a feature against its limit. */
export function formatCountOfLimit(count: number, limit: number): string {
  return `${count} of ${limit}`;
}
