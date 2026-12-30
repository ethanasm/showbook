/**
 * The credit line under a venue or artist photo (`PhotoCredit` in
 * `@showbook/shared`). Ticketmaster and Spotify pictures have none.
 *
 * Venue photos: the nightly photo refresh stores the photographer next to the
 * photo name. When the stored credit belongs to another photo (a new venue, or
 * a name another writer changed) this asks Google again, with the same free
 * photos-only call the refresh makes, and stores both.
 *
 * Artist photos: Commons is asked when the page is opened and the answer is
 * kept in memory for a day.
 *
 * Neither may hold up the page: after `LOOKUP_WAIT_MS` the credit falls back
 * to a link to the photo's source and the lookup finishes in the background.
 * A source that failed or was too slow is left alone for `PAUSE_MS`, so an
 * outage doesn't slow every page.
 */

import { eq } from 'drizzle-orm';
import { venues, type Database } from '@showbook/db';
import { isDemoUserId, type PhotoCredit } from '@showbook/shared';
import { child } from '@showbook/observability';

import { getPlacePhoto, type PlacePhoto } from './google-places';
import { commonsFilename, fetchCommonsCredit, type CommonsFileCredit } from './wikidata';

const log = child({ component: 'api.photo-credit' });

const LOOKUP_WAIT_MS = 2_000;
const PAUSE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_REMEMBERED = 1_000;

type Remembered<T> = Map<string, { value: T; until: number }>;

function recall<T>(memory: Remembered<T>, key: string): T | undefined {
  const hit = memory.get(key);
  return hit && hit.until > Date.now() ? hit.value : undefined;
}

function remember<T>(memory: Remembered<T>, key: string, value: T): void {
  // Oldest out first; Map keeps insertion order.
  if (memory.size >= MAX_REMEMBERED) memory.delete(memory.keys().next().value as string);
  memory.delete(key);
  memory.set(key, { value, until: Date.now() + DAY_MS });
}

/** One place credits come from. Pages asking for the same photo share a lookup. */
class CreditSource<T> {
  private readonly running = new Map<string, Promise<T | null>>();
  private pausedUntil = 0;

  resume(): void {
    this.pausedUntil = 0;
  }

  /** The answer, or null when it fails or takes longer than the page should wait. */
  async ask(
    key: string,
    lookUp: () => Promise<T | null>,
    onError: (err: unknown) => void,
  ): Promise<T | null> {
    let work = this.running.get(key);
    if (!work) {
      if (Date.now() < this.pausedUntil) return null;
      work = lookUp()
        .catch((err: unknown) => {
          this.pausedUntil = Date.now() + PAUSE_MS;
          onError(err);
          return null;
        })
        .finally(() => this.running.delete(key));
      this.running.set(key, work);
    }
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        this.pausedUntil = Date.now() + PAUSE_MS;
        resolve(null);
      }, LOOKUP_WAIT_MS);
    });
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}

type VenueCredit = NonNullable<typeof venues.$inferSelect['photoCredit']>;

type CreditedVenue = Pick<
  typeof venues.$inferSelect,
  'id' | 'name' | 'city' | 'googlePlaceId' | 'photoUrl' | 'photoCredit'
>;

/** The columns to store for a photo Google just returned. */
export function placePhotoColumns(photo: PlacePhoto) {
  return {
    photoUrl: photo.name,
    photoCredit: {
      photo: photo.name,
      author: photo.author,
      authorUrl: photo.authorUrl,
      sourceUrl: photo.sourceUrl,
    },
  };
}

/** Places Google had no photo for, so each page view doesn't ask again. */
const photoless: Remembered<true> = new Map();
const google = new CreditSource<VenueCredit>();

async function lookUpVenueCredit(db: Database, venue: CreditedVenue, placeId: string) {
  const photo = await getPlacePhoto(placeId, { throwOnError: true });
  if (!photo) {
    remember(photoless, placeId, true);
    return null;
  }
  const columns = placePhotoColumns(photo);
  await db.update(venues).set(columns).where(eq(venues.id, venue.id));
  return columns.photoCredit;
}

export async function venuePhotoCredit(
  db: Database,
  venue: CreditedVenue,
  userId: string,
): Promise<PhotoCredit | null> {
  const { googlePlaceId, photoUrl } = venue;
  // The demo is never shown Google photos (`demoSkipsVenuePhoto`).
  if (!googlePlaceId || isDemoUserId(userId)) return null;
  const storedIsGoogle = Boolean(photoUrl) && !photoUrl!.startsWith('http');

  let credit = storedIsGoogle && venue.photoCredit?.photo === photoUrl ? venue.photoCredit : null;
  if (!credit && process.env.GOOGLE_PLACES_API_KEY && !recall(photoless, googlePlaceId)) {
    credit = await google.ask(
      googlePlaceId,
      () => lookUpVenueCredit(db, venue, googlePlaceId),
      (err) =>
        log.warn(
          { err, event: 'venue.photo.credit_failed', venueId: venue.id },
          'Venue photo credit lookup failed',
        ),
    );
  }
  if (!credit && !storedIsGoogle) return null;

  const place = new URLSearchParams({
    api: '1',
    query: `${venue.name} ${venue.city}`,
    query_place_id: googlePlaceId,
  });
  return {
    source: 'google',
    author: credit?.author ?? null,
    authorUrl: credit?.authorUrl ?? null,
    license: null,
    licenseUrl: null,
    sourceUrl: credit?.sourceUrl ?? `https://www.google.com/maps/search/?${place.toString()}`,
  };
}

const commonsCredits: Remembered<CommonsFileCredit> = new Map();
const commons = new CreditSource<CommonsFileCredit>();

/** The pause after a failure outlives a test. */
export function _resetPhotoCreditPausesForTests(): void {
  google.resume();
  commons.resume();
}

export async function artistPhotoCredit(imageUrl: string | null): Promise<PhotoCredit | null> {
  const filename = imageUrl ? commonsFilename(imageUrl) : null;
  if (!filename) return null;

  let credit: CommonsFileCredit | null = recall(commonsCredits, filename) ?? null;
  if (!credit && process.env.WIKIDATA_ENRICHMENT_DISABLED !== '1') {
    credit = await commons.ask(
      filename,
      async () => {
        const found = await fetchCommonsCredit(filename);
        remember(commonsCredits, filename, found);
        return found;
      },
      (err) =>
        log.warn(
          { err, event: 'performer.photo.credit_failed' },
          'Wikimedia Commons credit lookup failed',
        ),
    );
  }
  return {
    source: 'commons',
    author: credit?.author ?? null,
    authorUrl: null,
    license: credit?.license ?? null,
    licenseUrl: credit?.licenseUrl ?? null,
    sourceUrl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(filename.replace(/ /g, '_'))}`,
  };
}
