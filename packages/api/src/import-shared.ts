import { and, eq, inArray } from 'drizzle-orm';
import { performers, userPerformerFollows, type Database } from '@showbook/db';
import {
  searchAttractions,
  selectBestImage,
  extractMusicbrainzId,
  isTmRateLimited,
  type TMAttraction,
} from './ticketmaster';
import { matchOrCreatePerformer } from './performer-matcher';
import { enqueueIngestPerformer } from './job-queue';
import { child } from '@showbook/observability';

const log = child({ component: 'api.import-shared' });

// Cap how many third-party artists we resolve against Ticketmaster in
// one listFollowed call. With concurrency=8 and ~300ms/request this
// caps end-to-end latency at ~5s for a heavy user.
export const TM_RESOLVE_CAP = 200;
const TM_RESOLVE_CONCURRENCY = 8;

export interface SourceArtist {
  /** Provider-native id (e.g. Spotify artist id). */
  externalId: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
}

export interface ResolvedArtistItem {
  externalId: string;
  name: string;
  imageUrl: string | null;
  genres: string[];
  tmMatch: {
    tmAttractionId: string;
    name: string;
    imageUrl: string | null;
    musicbrainzId: string | null;
  } | null;
  alreadyFollowed: boolean;
  /** False when Ticketmaster wasn't asked or didn't answer. */
  checked: boolean;
}

export interface ResolvedListResult {
  items: ResolvedArtistItem[];
  totalCount: number;
  resolvedCount: number;
  truncated: boolean;
  /** Why Ticketmaster stopped answering: rate limited, or today's share is used up. */
  refusal: Error | null;
}

/** The match, null for none, or undefined where there was no answer. */
type TmAnswer = TMAttraction | null | undefined;

async function resolveTmInBatches(
  artistNames: string[],
): Promise<{ answers: TmAnswer[]; refusal: Error | null }> {
  const results: TmAnswer[] = new Array(artistNames.length).fill(undefined);
  // Out of today's share, or Ticketmaster is throttling: the rest would fail too.
  let refusal: Error | null = null;
  for (let i = 0; i < artistNames.length && !refusal; i += TM_RESOLVE_CONCURRENCY) {
    const batch = artistNames
      .slice(i, i + TM_RESOLVE_CONCURRENCY)
      .map((name, j) =>
        searchAttractions(name)
          .then((rows) => {
            // TM returns fuzzy matches; require an exact case-insensitive
            // name match so we'd rather skip than mis-match.
            const exact = rows.find(
              (r) => r.name.toLowerCase() === name.toLowerCase(),
            );
            results[i + j] = exact ?? null;
          })
          .catch((err) => {
            if (isTmRateLimited(err)) refusal = err as Error;
            log.warn(
              { err, event: 'import.tm_resolve.failed', name },
              'TM resolve failed for artist',
            );
          }),
      );
    await Promise.all(batch);
  }
  return { answers: results, refusal };
}

/**
 * Given a provider's followed-artist list, resolve each name against
 * Ticketmaster and check which matches the user already follows. Returns
 * a structure ready for the provider import routers (Spotify, Apple Music);
 * each caller keeps its provider-specific id field name on top.
 */
export async function resolveArtistsForImport(
  db: Database,
  userId: string,
  sourceArtists: SourceArtist[],
): Promise<ResolvedListResult> {
  const head = sourceArtists.slice(0, TM_RESOLVE_CAP);
  const tail = sourceArtists.slice(TM_RESOLVE_CAP);

  const { answers: tmMatches, refusal } = await resolveTmInBatches(head.map((a) => a.name));

  const matchedTmIds = tmMatches
    .map((m) => m?.id)
    .filter((id): id is string => Boolean(id));

  const followedTmIds = new Set<string>();
  if (matchedTmIds.length > 0) {
    const rows = await db
      .select({ tmAttractionId: performers.ticketmasterAttractionId })
      .from(performers)
      .innerJoin(
        userPerformerFollows,
        eq(userPerformerFollows.performerId, performers.id),
      )
      .where(
        and(
          eq(userPerformerFollows.userId, userId),
          inArray(performers.ticketmasterAttractionId, matchedTmIds),
        ),
      );
    for (const r of rows) {
      if (r.tmAttractionId) followedTmIds.add(r.tmAttractionId);
    }
  }

  const items: ResolvedArtistItem[] = head.map((artist, i) => {
    const tm = tmMatches[i];
    return {
      externalId: artist.externalId,
      name: artist.name,
      imageUrl: artist.imageUrl,
      genres: artist.genres,
      tmMatch: tm
        ? {
            tmAttractionId: tm.id,
            name: tm.name,
            imageUrl: selectBestImage(tm.images) ?? null,
            musicbrainzId: extractMusicbrainzId(tm) ?? null,
          }
        : null,
      alreadyFollowed: tm ? followedTmIds.has(tm.id) : false,
      checked: tm !== undefined,
    };
  });

  const overflow: ResolvedArtistItem[] = tail.map((artist) => ({
    externalId: artist.externalId,
    name: artist.name,
    imageUrl: artist.imageUrl,
    genres: artist.genres,
    tmMatch: null,
    alreadyFollowed: false,
    checked: false,
  }));

  return {
    items: [...items, ...overflow],
    totalCount: sourceArtists.length,
    resolvedCount: head.length,
    truncated: tail.length > 0,
    refusal,
  };
}

export interface ImportArtistInput {
  tmAttractionId: string;
  name: string;
  imageUrl?: string;
  musicbrainzId?: string;
  // When the source provider is Spotify, the followed-artist payload
  // already carries the Spotify catalog id. Threading it through saves a
  // redundant search call later — the inline hook in
  // `matchOrCreatePerformer` will only fire when this is absent.
  spotifyArtistId?: string;
}

/**
 * For each TM-matched artist run the same match-or-create + follow +
 * ingest path that `performers.followAttraction` uses. Returns
 * per-artist outcomes so callers can render a summary.
 */
export async function importSelectedArtists(
  db: Database,
  userId: string,
  artists: ImportArtistInput[],
  source: string,
): Promise<{
  imported: { performerId: string; name: string }[];
  skipped: { name: string; reason: string }[];
}> {
  const imported: { performerId: string; name: string }[] = [];
  const skipped: { name: string; reason: string }[] = [];

  for (const artist of artists) {
    try {
      const { performer } = await matchOrCreatePerformer({
        name: artist.name,
        tmAttractionId: artist.tmAttractionId,
        imageUrl: artist.imageUrl,
        musicbrainzId: artist.musicbrainzId,
        spotifyArtistId: artist.spotifyArtistId,
      });
      await db
        .insert(userPerformerFollows)
        .values({ userId, performerId: performer.id })
        .onConflictDoNothing();
      await enqueueIngestPerformer(performer.id, { userId });
      imported.push({ performerId: performer.id, name: performer.name });
    } catch (err) {
      log.warn(
        { err, event: 'import.artist.failed', source, name: artist.name },
        'Failed to import single artist',
      );
      skipped.push({ name: artist.name, reason: 'import failed' });
    }
  }

  return { imported, skipped };
}
