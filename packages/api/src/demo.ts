/**
 * The demo account: one shared account a visitor (or a store reviewer) can
 * open without signing in.
 *
 * - Off unless `SHOWBOOK_DEMO_ENABLED=1`. Turning it off ends every demo
 *   session on its next request.
 * - Read-only. `enforceAuth` in `trpc.ts` refuses every mutation that is not
 *   in `DEMO_LOOKUPS`, so nothing one visitor does is seen by the next. The Gmail and Spotify switches are
 *   off for it, which covers the OAuth routes.
 * - It is one user to the spend meter: all visitors together cost at most
 *   one user's daily cap.
 * - The shows are real ones, with their real dates and setlists; only the
 *   seats, prices and notes are made up. Artists and venues are rows in the
 *   shared catalog, so photos, maps and predicted setlists work as they do
 *   for everyone.
 * - It is brought up to date on the first visit of each San Francisco day:
 *   passed shows move on, and real listings fill in when few are left ahead.
 */

import { createHash } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { and, asc, eq, gte, inArray, isNotNull, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  announcements,
  db as defaultDb,
  performers,
  showAnnouncementLinks,
  showPerformers,
  shows,
  userPerformerFollows,
  userPreferences,
  userRegions,
  userVenueFollows,
  users,
  venues,
  type Database,
} from '@showbook/db';
import {
  DEMO_READ_ONLY_MESSAGE,
  DEMO_USER_EMAIL,
  DEMO_USER_ID,
  todayInTimeZone,
  type PerformerSetlist,
  type PerformerSetlistsMap,
} from '@showbook/shared';
import { child } from '@showbook/observability';
import {
  DEMO_ARTISTS,
  DEMO_FOLLOWED_ARTISTS,
  DEMO_FOLLOWED_VENUES,
  DEMO_MIN_UPCOMING,
  DEMO_REGION,
  DEMO_SHOWS,
  DEMO_VENUES,
  demoShowsOn,
  type DemoShow,
  type DemoSong,
} from './demo-data';

const log = child({ component: 'api.demo' });

/**
 * Mutations that only look something up and write nothing, so the Add screen
 * works in the demo up to the save. Reading an uploaded poster, playbill or
 * PDF is left out: it costs the most and the demo has no use for it.
 */
const DEMO_LOOKUPS: ReadonlySet<string> = new Set([
  'enrichment.parseChat',
  'enrichment.fetchTMEventByUrl',
]);

export function isDemoLookup(path: string): boolean {
  return DEMO_LOOKUPS.has(path);
}

/** What a mutation answers in the demo. The formatter adds `data.demoReadOnly`. */
export class DemoReadOnlyError extends TRPCError {
  constructor() {
    super({ code: 'FORBIDDEN', message: DEMO_READ_ONLY_MESSAGE });
    this.name = 'DemoReadOnlyError';
  }
}

export interface DemoUser {
  id: string;
  email: string;
  name: string;
  image: null;
}

const DEMO_USER: DemoUser = {
  id: DEMO_USER_ID,
  email: DEMO_USER_EMAIL,
  name: 'Demo',
  image: null,
};

/** Every demo venue is in the Bay Area. */
const DEMO_TIME_ZONE = 'America/Los_Angeles';

/** Changes when a deploy edits the list, so the edit shows the same day. */
const LIST_VERSION = createHash('sha256')
  .update(JSON.stringify([DEMO_SHOWS, DEMO_ARTISTS, DEMO_FOLLOWED_ARTISTS, DEMO_FOLLOWED_VENUES]))
  .digest('hex')
  .slice(0, 12);

function toSetlist(setlist: NonNullable<DemoShow['setlist']>): PerformerSetlist {
  const songs = (list: DemoSong[]) =>
    list.map((s) => (typeof s === 'string' ? { title: s } : { title: s[0], note: s[1] }));
  return {
    sections: [
      { kind: 'set', songs: songs(setlist.main) },
      ...(setlist.encore ? [{ kind: 'encore' as const, songs: songs(setlist.encore) }] : []),
    ],
  };
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * The shared row for each artist, created when the catalog lacks it. The
 * MusicBrainz id decides; a row that has the name but another artist's id is
 * never used, and one with no id yet is given it, so that the nightly lookup
 * by name can't settle on someone else.
 */
async function resolvePerformers(tx: Tx): Promise<Map<string, string>> {
  const artists = Object.entries(DEMO_ARTISTS);
  const mbids = artists.flatMap(([, mbid]) => (mbid ? [mbid] : []));
  const found = await tx
    .select({ id: performers.id, name: performers.name, mbid: performers.musicbrainzId })
    .from(performers)
    .where(
      or(
        inArray(performers.musicbrainzId, mbids),
        // `lower()` leaves letters like Ü alone under some locales.
        inArray(performers.name, artists.map(([name]) => name)),
        inArray(sql`lower(${performers.name})`, artists.map(([name]) => name.toLowerCase())),
      ),
    )
    // Same-named rows exist; prefer one Ticketmaster knows.
    .orderBy(sql`${performers.ticketmasterAttractionId} IS NULL`, performers.id);

  const out = new Map<string, string>();
  for (const [name, mbid] of artists) {
    const sameName = found.filter((row) => row.name.toLowerCase() === name.toLowerCase());
    const row = mbid
      ? (found.find((r) => r.mbid === mbid) ?? sameName.find((r) => r.mbid === null))
      : sameName[0];
    if (row) {
      if (mbid && row.mbid === null) {
        await tx.update(performers).set({ musicbrainzId: mbid }).where(eq(performers.id, row.id));
      }
      out.set(name, row.id);
      continue;
    }
    const [created] = await tx
      .insert(performers)
      .values({ name, musicbrainzId: mbid })
      .returning({ id: performers.id });
    out.set(name, created!.id);
  }
  return out;
}

async function resolveVenues(tx: Tx): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const venue of DEMO_VENUES) {
    const [existing] = await tx
      .select({ id: venues.id })
      .from(venues)
      .where(
        and(
          sql`lower(${venues.name}) = ${venue.name.toLowerCase()}`,
          sql`lower(${venues.city}) = ${venue.city.toLowerCase()}`,
        ),
      )
      .orderBy(sql`${venues.ticketmasterVenueId} IS NULL`, venues.id)
      .limit(1);
    if (existing) {
      out.set(venue.name, existing.id);
      continue;
    }
    const [created] = await tx.insert(venues).values(venue).returning({ id: venues.id });
    out.set(venue.name, created!.id);
  }
  return out;
}

/**
 * Real upcoming shows from the catalog's listings at the demo's venues, to
 * watch when few of the written ones are left. Single nights only, one per
 * artist, and never a second show by an artist already in the demo's future.
 */
async function listingsToWatch(
  tx: Tx,
  args: { today: string; venueIds: string[]; takenPerformerIds: string[]; count: number },
) {
  if (args.count <= 0) return [];
  const rows = await tx
    .select({
      id: announcements.id,
      kind: announcements.kind,
      venueId: announcements.venueId,
      date: announcements.showDate,
      performerId: announcements.headlinerPerformerId,
      supportIds: announcements.supportPerformerIds,
      ticketUrl: announcements.ticketUrl,
    })
    .from(announcements)
    .where(
      and(
        inArray(announcements.venueId, args.venueIds),
        inArray(announcements.kind, ['concert', 'comedy']),
        eq(announcements.source, 'ticketmaster'),
        ne(announcements.onSaleStatus, 'cancelled'),
        isNotNull(announcements.headlinerPerformerId),
        gte(announcements.showDate, args.today),
        sql`coalesce(${announcements.runEndDate}, ${announcements.showDate}) = ${announcements.showDate}`,
      ),
    )
    .orderBy(asc(announcements.showDate), asc(announcements.id))
    .limit(100);
  const taken = new Set(args.takenPerformerIds);
  const picked: Array<(typeof rows)[number] & { performerId: string }> = [];
  for (const row of rows) {
    if (picked.length === args.count) break;
    if (!row.performerId || taken.has(row.performerId)) continue;
    taken.add(row.performerId);
    picked.push({ ...row, performerId: row.performerId });
  }
  return picked;
}

/**
 * Create or refresh the demo account. The written shows have fixed ids, so a
 * refresh never breaks a page another visitor has open on one. Runs at most once per San
 * Francisco day, and again when a deploy changes the list; `force` skips
 * that check.
 */
export async function ensureDemoUser(
  args: { db?: Database; now?: Date; force?: boolean } = {},
): Promise<DemoUser> {
  const db = args.db ?? defaultDb;
  const now = args.now ?? new Date();

  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('showbook.demo'))`);

    const today = todayInTimeZone(DEMO_TIME_ZONE, now);
    const current = demoShowsOn(today);
    const currentIds = current.map((s) => s.id);
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, DEMO_USER_ID))
      .limit(1);
    if (user && !args.force) {
      const [fresh] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(shows)
        .where(
          and(
            eq(shows.userId, DEMO_USER_ID),
            inArray(shows.id, currentIds),
            sql`${shows.sourceRefs}->>'demoDay' = ${today}`,
            sql`${shows.sourceRefs}->>'demoList' = ${LIST_VERSION}`,
          ),
        );
      if (fresh?.n === current.length) return;
    }

    // The two feature switches stay off whatever an admin set: both would
    // let a visitor connect their own account to a shared one.
    await tx
      .insert(users)
      .values({ ...DEMO_USER, gmailEnabled: false, spotifyEnabled: false })
      .onConflictDoUpdate({
        target: users.id,
        set: { gmailEnabled: false, spotifyEnabled: false },
      });
    await tx
      .insert(userPreferences)
      .values({
        userId: DEMO_USER_ID,
        emailNotifications: false,
        pushNotifications: false,
        completedOnboardingAt: now,
      })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: { emailNotifications: false, pushNotifications: false },
      });

    const performerIds = await resolvePerformers(tx);
    const performerId = (name: string) => performerIds.get(name)!;
    const venueIds = await resolveVenues(tx);

    const stored = new Map(
      (
        await tx
          .select({ id: shows.id, setlists: shows.setlists })
          .from(shows)
          .where(eq(shows.userId, DEMO_USER_ID))
      ).map((s) => [s.id, s.setlists]),
    );
    const sourceRefs = { demoDay: today, demoList: LIST_VERSION };

    for (const show of current) {
      const cast = [
        ...(show.headliner ? [{ name: show.headliner, role: 'headliner' as const }] : []),
        ...(show.support ?? []).map((name) => ({ name, role: 'support' as const })),
      ].map((c, i) => ({
        showId: show.id,
        performerId: performerId(c.name),
        role: c.role,
        sortOrder: i,
      }));
      // Keep what the nightly jobs fetched: openers' sets, and the setlist of
      // a show that has passed since this list was written.
      const kept = Object.entries(stored.get(show.id) ?? {}).filter(([id]) =>
        cast.some((c) => c.performerId === id),
      );
      const merged: PerformerSetlistsMap = {
        ...Object.fromEntries(kept),
        ...(show.setlist &&
          show.headliner && { [performerId(show.headliner)]: toSetlist(show.setlist) }),
      };
      const row = {
        userId: DEMO_USER_ID,
        kind: show.kind,
        state: show.state,
        venueId: venueIds.get(show.venue)!,
        date: show.date,
        endDate: show.endDate ?? null,
        seat: show.seat ?? null,
        pricePaid: show.pricePaid ?? null,
        ticketCount: show.ticketCount ?? 1,
        tourName: show.tourName ?? null,
        productionName: show.productionName ?? null,
        notes: show.notes ?? null,
        setlists: Object.keys(merged).length > 0 ? merged : null,
        sourceRefs,
        updatedAt: now,
      };
      await tx
        .insert(shows)
        .values({ id: show.id, ...row })
        .onConflictDoUpdate({ target: shows.id, set: row });
      await tx.delete(showPerformers).where(eq(showPerformers.showId, show.id));
      if (cast.length > 0) await tx.insert(showPerformers).values(cast);
    }

    const upcoming = current.filter((s) => s.state !== 'past');
    const listings = await listingsToWatch(tx, {
      today,
      venueIds: [...venueIds.values()],
      takenPerformerIds: upcoming.flatMap((s) => (s.headliner ? [performerId(s.headliner)] : [])),
      count: DEMO_MIN_UPCOMING - upcoming.length,
    });
    for (const listing of listings) {
      const row = {
        userId: DEMO_USER_ID,
        kind: listing.kind,
        state: 'watching' as const,
        venueId: listing.venueId,
        date: listing.date,
        ticketUrl: listing.ticketUrl,
        sourceRefs,
        updatedAt: now,
      };
      // The listing's own id, so the link survives tomorrow's refresh.
      await tx
        .insert(shows)
        .values({ id: listing.id, ...row })
        .onConflictDoUpdate({ target: shows.id, set: row });
      // Replaced, not added to: the bill can change when a show is moved.
      const supportIds = [...new Set(listing.supportIds ?? [])].filter(
        (id) => id !== listing.performerId,
      );
      const known =
        supportIds.length > 0
          ? await tx
              .select({ id: performers.id })
              .from(performers)
              .where(inArray(performers.id, supportIds))
          : [];
      const billed = [
        listing.performerId,
        ...supportIds.filter((id) => known.some((p) => p.id === id)),
      ];
      await tx.delete(showPerformers).where(eq(showPerformers.showId, listing.id));
      await tx.insert(showPerformers).values(
        billed.map((performerId, i) => ({
          showId: listing.id,
          performerId,
          role: i === 0 ? ('headliner' as const) : ('support' as const),
          sortOrder: i,
        })),
      );
      // Discover then shows it as saved.
      await tx
        .insert(showAnnouncementLinks)
        .values({ showId: listing.id, announcementId: listing.id })
        .onConflictDoNothing();
    }
    if (upcoming.length + listings.length < DEMO_MIN_UPCOMING) {
      log.warn(
        { event: 'demo.running_low', count: upcoming.length + listings.length },
        'The demo has few upcoming shows; add real ones to demo-data.ts',
      );
    }

    await tx
      .delete(shows)
      .where(
        and(
          eq(shows.userId, DEMO_USER_ID),
          notInArray(shows.id, [...currentIds, ...listings.map((l) => l.id)]),
        ),
      );

    const followedArtistIds = DEMO_FOLLOWED_ARTISTS.map(performerId);
    const followedVenueIds = DEMO_FOLLOWED_VENUES.map((name) => venueIds.get(name)!);
    await tx
      .delete(userPerformerFollows)
      .where(
        and(
          eq(userPerformerFollows.userId, DEMO_USER_ID),
          notInArray(userPerformerFollows.performerId, followedArtistIds),
        ),
      );
    await tx
      .delete(userVenueFollows)
      .where(
        and(
          eq(userVenueFollows.userId, DEMO_USER_ID),
          notInArray(userVenueFollows.venueId, followedVenueIds),
        ),
      );

    await tx
      .insert(userPerformerFollows)
      .values(
        followedArtistIds.map((id) => ({ userId: DEMO_USER_ID, performerId: id })),
      )
      .onConflictDoNothing();
    await tx
      .insert(userVenueFollows)
      .values(
        followedVenueIds.map((id) => ({ userId: DEMO_USER_ID, venueId: id })),
      )
      .onConflictDoNothing();
    const [region] = await tx
      .select({ id: userRegions.id })
      .from(userRegions)
      .where(eq(userRegions.userId, DEMO_USER_ID))
      .limit(1);
    if (!region) {
      await tx.insert(userRegions).values({ userId: DEMO_USER_ID, ...DEMO_REGION });
    }
    log.info({ event: 'demo.refreshed', count: current.length + listings.length }, 'Demo account refreshed');
  });

  return DEMO_USER;
}
