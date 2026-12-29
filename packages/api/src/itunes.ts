import { child } from '@showbook/observability';

const log = child({ component: 'api.itunes', provider: 'itunes' });

const SEARCH_URL = 'https://itunes.apple.com/search';

export class ITunesError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: string,
  ) {
    super(message);
    this.name = 'ITunesError';
  }
}

interface ITunesSearchResultRaw {
  resultCount: number;
  results: Array<{
    artistName?: string;
    trackName?: string;
    previewUrl?: string;
    trackTimeMillis?: number;
    kind?: string;
  }>;
}

export interface ITunesTrackPreview {
  artist: string;
  title: string;
  previewUrl: string;
  durationMs: number | null;
}

/** Results to look through. The right recording is often not near the top. */
const SEARCH_LIMIT = 50;

/** Lower-case words, with accents and punctuation removed; "&" is "and". */
function words(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f'\u2018\u2019]/g, '')
    .toLowerCase()
    .replace(/[&+]/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Not the artist's own recording, whatever the title says. */
const IMITATION = /\b(karaoke|tribute|cover|covers|instrumental|originally|style)\b/;

/** Title suffixes that still name the same song. */
const SAME_SONG =
  /\b(live|remaster|remastered|feat|ft|featuring|with|from|version|edit|mix|mono|stereo|explicit|bonus|acoustic|demo|single|deluxe)\b/;

/**
 * `title` without its trailing "(Live)", "[feat. X]" or " - 2011 Remaster"
 * parts. A part that says nothing we recognise is kept, since it may be the
 * song's name ("Time (Clock of the Heart)"). Null for an imitation.
 */
function baseTitle(title: string): string | null {
  let rest = title.trim();
  for (;;) {
    const opener = rest.endsWith(')') ? '(' : rest.endsWith(']') ? '[' : ' - ';
    const at = rest.lastIndexOf(opener);
    if (at <= 0) return words(rest);
    const part = words(rest.slice(at));
    if (IMITATION.test(part)) return null;
    if (!SAME_SONG.test(part)) return words(rest);
    rest = rest.slice(0, at).trim();
  }
}

/** 2 for the same title, 1 for the same song with a suffix, 0 otherwise. */
function titleScore(found: string, wanted: string): number {
  const target = words(wanted);
  if (!target) return 0;
  if (words(found) === target) return 2;
  const base = baseTitle(found);
  return base !== null && base === baseTitle(wanted) ? 1 : 0;
}

const withoutThe = (name: string): string => words(name).replace(/^the (?=.)/, '');

/** 2 when the credit is the artist, 1 when it is one of several, else 0. */
function artistScore(credit: string, wanted: string): number {
  const target = withoutThe(wanted);
  if (!target) return 0;
  if (withoutThe(credit) === target) return 2;
  const parts = credit.split(/[,&+/]| (?:feat|ft|featuring|with|and|x)\.? /i);
  return parts.some((part) => withoutThe(part) === target) ? 1 : 0;
}

/**
 * Search Apple's iTunes Search API for a track preview. The only source of
 * the setlist rows' 30-second clips, for every user, with no account
 * needed. The `audio-ssl.itunes.apple.com` host does *not* return
 * `Access-Control-Allow-Origin`, so the page-side <audio> element
 * must NOT set `crossOrigin = "anonymous"` (see preview-player.tsx)
 * or the playback `.play()` promise will reject.
 *
 * The clip is stored on a catalog row every user sees, so the result must be
 * that song by that artist. iTunes ranks loosely: a cover, or another song by
 * the same artist, can come first. A shared credit ("X & Y") or a suffix that
 * names the same song ("Song (Live)") is accepted when nothing closer exists.
 *
 * Returns `null` when iTunes answered and has no such clip, which callers
 * may cache. Anything else throws an `ITunesError`: status 403 is Apple's
 * rate limit, 0 a network failure.
 *
 * Apple's documented limit is ~20 req/min per IP; well above what a
 * single user clicking inline ▶ buttons can produce. The caller
 * applies its own per-user rate-limit guard before reaching here.
 */
export async function searchTrackPreview(
  artist: string,
  title: string,
): Promise<ITunesTrackPreview | null> {
  const term = `${artist} ${title}`.trim();
  if (!term) return null;
  const url = `${SEARCH_URL}?term=${encodeURIComponent(term)}&entity=song&limit=${SEARCH_LIMIT}&media=music`;
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    log.warn(
      { err, event: 'itunes.request.network_error', term },
      'iTunes search network error',
    );
    throw new ITunesError('iTunes unreachable', 0);
  }
  const durationMs = Date.now() - startedAt;
  if (response.status === 403) {
    log.warn(
      { event: 'itunes.preview.rate_limited', durationMs, term },
      'iTunes search rate-limited (403)',
    );
    throw new ITunesError('iTunes rate limited', 403);
  }
  if (!response.ok) {
    log.warn(
      { event: 'itunes.request.error', status: response.status, durationMs },
      'iTunes non-OK response',
    );
    throw new ITunesError(`iTunes search ${response.status}`, response.status);
  }
  let data: ITunesSearchResultRaw;
  try {
    data = (await response.json()) as ITunesSearchResultRaw;
  } catch (err) {
    log.warn(
      { err, event: 'itunes.request.parse_error', durationMs },
      'iTunes returned non-JSON body',
    );
    throw new ITunesError('iTunes returned non-JSON body', response.status);
  }
  let top: ITunesSearchResultRaw['results'][number] | undefined;
  let best = 0;
  for (const r of data.results ?? []) {
    if (r.kind !== 'song' || !r.previewUrl) continue;
    const byTitle = titleScore(r.trackName ?? '', title);
    const byArtist = artistScore(r.artistName ?? '', artist);
    // Title first: the studio version by "X & Y" beats a live cut by "X".
    const score = byTitle && byArtist ? byTitle * 10 + byArtist : 0;
    if (score > best) {
      best = score;
      top = r;
    }
  }
  if (!top?.previewUrl) return null;
  return {
    artist: top.artistName ?? artist,
    title: top.trackName ?? title,
    previewUrl: top.previewUrl,
    durationMs: typeof top.trackTimeMillis === 'number' ? top.trackTimeMillis : null,
  };
}
