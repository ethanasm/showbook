import { child } from '@showbook/observability';
import { matchScore } from './song-match';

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
    trackViewUrl?: string;
    trackTimeMillis?: number;
    kind?: string;
  }>;
}

export interface ITunesTrackPreview {
  artist: string;
  title: string;
  previewUrl: string;
  /** The song's iTunes Store page. */
  storeUrl: string;
  durationMs: number | null;
}

/**
 * Apple's `trackViewUrl` with `app=itunes`, which opens the song in the
 * iTunes Store, where it is sold, rather than in Apple Music. Null for
 * anything that isn't an Apple page.
 */
function itunesStoreUrl(trackViewUrl: string | undefined): string | null {
  if (!trackViewUrl) return null;
  let url: URL;
  try {
    url = new URL(trackViewUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.hostname !== 'music.apple.com' && url.hostname !== 'itunes.apple.com') return null;
  url.searchParams.set('app', 'itunes');
  return url.toString();
}

/** Results to look through. The right recording is often not near the top. */
const SEARCH_LIMIT = 50;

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
 * A song without a store page is skipped: Apple allows its clips only next to
 * a link to where the song is sold.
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
  let storeUrl: string | null = null;
  let best = 0;
  for (const r of data.results ?? []) {
    const page = itunesStoreUrl(r.trackViewUrl);
    if (r.kind !== 'song' || !r.previewUrl || !page) continue;
    const score = matchScore(
      { title: r.trackName ?? '', artist: r.artistName ?? '' },
      { title, artist },
    );
    if (score > best) {
      best = score;
      top = r;
      storeUrl = page;
    }
  }
  if (!top?.previewUrl || !storeUrl) return null;
  return {
    artist: top.artistName ?? artist,
    title: top.trackName ?? title,
    previewUrl: top.previewUrl,
    storeUrl,
    durationMs: typeof top.trackTimeMillis === 'number' ? top.trackTimeMillis : null,
  };
}
