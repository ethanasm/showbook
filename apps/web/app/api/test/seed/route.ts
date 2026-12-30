import { NextResponse } from 'next/server';
import { testRouteGuard } from '../_guard';
import { workerEmail, workerName } from '../_worker';
import {
  db,
  eq,
  inArray,
  users,
  venues,
  performers,
  shows,
  showPerformers,
  announcements,
  showAnnouncementLinks,
  userVenueFollows,
  userPerformerFollows,
  userRegions,
  userPreferences,
  userDigestEntries,
} from '@showbook/db';
import {
  type PerformerSetlistsMap,
  singleMainSet,
} from '@showbook/shared';
import { runSongIndexRebuild } from '@showbook/jobs';

const VENUES = [
  { name: 'Madison Square Garden', city: 'New York', stateRegion: 'NY', country: 'US', latitude: 40.7505, longitude: -73.9934, ticketmasterVenueId: 'KovZpZA7AAEA', googlePlaceId: 'ChIJhRwB-yFawokR5Phil-QQ3zM' },
  { name: 'Radio City Music Hall', city: 'New York', stateRegion: 'NY', country: 'US', latitude: 40.76, longitude: -73.98, googlePlaceId: 'ChIJpVoj4WdZwokR9lNbEqR_3iA' },
  { name: 'Brooklyn Steel', city: 'Brooklyn', stateRegion: 'NY', country: 'US', latitude: 40.7122, longitude: -73.9413 },
  { name: 'Gershwin Theatre', city: 'New York', stateRegion: 'NY', country: 'US', latitude: 40.7621, longitude: -73.9854, ticketmasterVenueId: 'KovZpZAFkF7A' },
  { name: 'The Comedy Cellar', city: 'New York', stateRegion: 'NY', country: 'US', latitude: 40.7304, longitude: -74.0005 },
  { name: 'Randalls Island Park', city: 'New York', stateRegion: 'NY', country: 'US', latitude: 40.7932, longitude: -73.9212 },
  { name: 'The Beacon Theatre', city: 'New York', stateRegion: 'NY', country: 'US', latitude: 40.7785, longitude: -73.981 },
  { name: 'Irving Plaza', city: 'New York', stateRegion: 'NY', country: 'US', latitude: 40.7349, longitude: -73.9883 },
] as const;

const PERFORMERS = [
  { name: 'Radiohead', ticketmasterAttractionId: 'K8vZ91713wV' },
  { name: 'LCD Soundsystem' },
  { name: 'Massive Attack' },
  { name: 'Cynthia Erivo' },
  { name: 'Kristin Chenoweth' },
  { name: 'John Mulaney' },
  { name: 'Taylor Swift' },
  { name: 'Metallica' },
  { name: 'Phoebe Bridgers' },
  { name: 'Japanese Breakfast' },
  { name: 'The National' },
  { name: 'Dave Chappelle' },
  { name: 'Lin-Manuel Miranda' },
  { name: 'Sam Morril' },
  { name: 'Mark Normand' },
] as const;

interface ShowSeed {
  kind: 'concert' | 'theatre' | 'comedy' | 'festival';
  state: 'past' | 'ticketed' | 'watching';
  headliner: string;
  support?: string[];
  venueName: string;
  date: string;
  endDate?: string;
  seat?: string;
  pricePaid?: string;
  ticketCount?: number;
  tourName?: string;
  productionName?: string;
  setlist?: string[];
  supportSetlist?: string[];
  notes?: string;
}

// Forward-looking fixtures (ticketed / watching) are anchored relative to
// "now" so they can't rot into the past. A ticketed show flips to its
// effective "past" state at 4 AM the morning after (see
// `effectiveShowState`), so a hardcoded near-future calendar date
// silently became past the moment that day arrived — which is exactly what
// broke the hype-playlist pre-show specs once 2026-06-20 elapsed. Historical
// "past" shows keep their fixed dates; only the upcoming ones move with the
// clock.
function fromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const SHOWS: ShowSeed[] = [
  // Past concerts (5)
  { kind: 'concert', state: 'past', headliner: 'Radiohead', support: ['LCD Soundsystem'], venueName: 'Madison Square Garden', date: '2024-06-15', seat: 'FLOOR B · 12', pricePaid: '370.00', ticketCount: 2, tourName: 'In Rainbows Anniversary', setlist: ['15 Step', 'Bodysnatchers', 'Nude', 'Weird Fishes/Arpeggi', 'All I Need', 'Faust Arp', 'Reckoner', 'House of Cards', 'Jigsaw Falling into Place', 'Videotape'], supportSetlist: ['Daft Punk Is Playing at My House', 'All My Friends', 'Someone Great'], notes: 'Incredible night — Thom dedicated Videotape to the crowd.\nLCD opening set was tighter than expected.' },
  { kind: 'concert', state: 'past', headliner: 'LCD Soundsystem', venueName: 'Brooklyn Steel', date: '2024-08-22', seat: 'GA', pricePaid: '75.00' },
  { kind: 'concert', state: 'past', headliner: 'The National', venueName: 'The Beacon Theatre', date: '2024-09-10', seat: 'MEZZ · H22', pricePaid: '95.00' },
  { kind: 'concert', state: 'past', headliner: 'Japanese Breakfast', support: ['Phoebe Bridgers'], venueName: 'Irving Plaza', date: '2024-11-03', seat: 'GA', pricePaid: '45.00' },
  { kind: 'concert', state: 'past', headliner: 'Phoebe Bridgers', venueName: 'Radio City Music Hall', date: '2025-01-18', seat: 'ORCH · F14', pricePaid: '120.00' },

  // Past theatre (2)
  { kind: 'theatre', state: 'past', headliner: 'Wicked', productionName: 'Wicked', venueName: 'Gershwin Theatre', date: '2024-07-20', seat: 'ORCH L · 14', pricePaid: '500.00', ticketCount: 2 },
  { kind: 'theatre', state: 'past', headliner: 'Hamilton', productionName: 'Hamilton', venueName: 'Radio City Music Hall', date: '2024-12-28', seat: 'MEZZ · A8', pricePaid: '700.00', ticketCount: 2 },

  // Past comedy (2)
  { kind: 'comedy', state: 'past', headliner: 'John Mulaney', support: ['Sam Morril'], venueName: 'The Beacon Theatre', date: '2024-10-15', seat: 'ORCH · J18', pricePaid: '85.00' },
  { kind: 'comedy', state: 'past', headliner: 'Dave Chappelle', support: ['Mark Normand'], venueName: 'Madison Square Garden', date: '2025-02-14', seat: 'SEC 108 · R5', pricePaid: '150.00' },

  // Past festival (1)
  { kind: 'festival', state: 'past', headliner: 'Radiohead', support: ['LCD Soundsystem', 'Japanese Breakfast'], venueName: 'Randalls Island Park', date: '2024-06-07', endDate: '2024-06-09', seat: 'GA 3-DAY', pricePaid: '375.00', productionName: 'Governors Ball' },

  // Extra past for repeat stats (3)
  { kind: 'concert', state: 'past', headliner: 'Massive Attack', venueName: 'Brooklyn Steel', date: '2023-11-20', seat: 'GA', pricePaid: '65.00' },
  { kind: 'comedy', state: 'past', headliner: 'John Mulaney', venueName: 'The Comedy Cellar', date: '2023-08-05', pricePaid: '25.00' },
  { kind: 'concert', state: 'past', headliner: 'Metallica', venueName: 'Madison Square Garden', date: '2023-12-01', seat: 'SEC 224 · R12', pricePaid: '175.00' },

  // Ticketed (4) — dates relative to now so they stay pre-show. The soonest
  // upcoming show drives the Home "Next up" hero; keep it a concert (Taylor)
  // so the hero exposes an artist link — a theatre hero has none (see
  // home-improvements.spec.ts "hero card artist link").
  { kind: 'concert', state: 'ticketed', headliner: 'Taylor Swift', venueName: 'Madison Square Garden', date: fromNow(14), seat: 'FLOOR A · 8', pricePaid: '900.00', ticketCount: 2 },
  { kind: 'concert', state: 'ticketed', headliner: 'Radiohead', venueName: 'The Beacon Theatre', date: fromNow(50), seat: 'ORCH · C5', pricePaid: '195.00' },
  { kind: 'theatre', state: 'ticketed', headliner: 'Wicked', productionName: 'Wicked', venueName: 'Gershwin Theatre', date: fromNow(21), seat: 'FRONT MEZZ · B12', pricePaid: '275.00' },
  { kind: 'comedy', state: 'ticketed', headliner: 'John Mulaney', venueName: 'Radio City Music Hall', date: fromNow(66), seat: 'ORCH · G22', pricePaid: '110.00' },

  // Watching (3) — also relative so they stay upcoming.
  { kind: 'concert', state: 'watching', headliner: 'Massive Attack', venueName: 'Brooklyn Steel', date: fromNow(97) },
  { kind: 'concert', state: 'watching', headliner: 'Metallica', venueName: 'Madison Square Garden', date: fromNow(120) },
  { kind: 'festival', state: 'watching', headliner: 'The National', support: ['Japanese Breakfast', 'Phoebe Bridgers'], venueName: 'Randalls Island Park', date: fromNow(28), endDate: fromNow(30), productionName: 'Panorama Festival' },
];

export async function GET(request: Request) {
  const guardResponse = testRouteGuard();
  if (guardResponse) return guardResponse;

  const url = new URL(request.url);
  // ?worker=<index> makes the seed user-scoped: it operates on
  // `e2e-w<index>@showbook.dev` and intentionally leaves announcements
  // alone so parallel workers don't trample each other. Announcements
  // are seeded once by tests/global.setup.ts via the unworked call.
  const worker = url.searchParams.get('worker');
  const TEST_EMAIL = workerEmail(worker);
  const TEST_NAME = workerName(worker);
  const isWorkerSeed = worker != null;
  // Visual-audit option: leave the user with shows but no venue follows so
  // the `GetStartedHub` "card" variant renders on /home.
  const noFollows = url.searchParams.get('noFollows') === '1';

  // If ?addRegion is present, just add a single region without re-seeding
  if (url.searchParams.has('addRegion')) {
    const lat = parseFloat(url.searchParams.get('lat') ?? '0');
    const lng = parseFloat(url.searchParams.get('lng') ?? '0');
    const radius = parseInt(url.searchParams.get('radius') ?? '25', 10);
    const city = url.searchParams.get('city') ?? 'TestCity';

    const user = await db.query.users.findFirst({ where: eq(users.email, TEST_EMAIL) });
    if (!user) return NextResponse.json({ error: 'No test user' }, { status: 404 });

    const existing = await db.select({ id: userRegions.id }).from(userRegions).where(eq(userRegions.userId, user.id));
    if (existing.length >= 5) {
      return NextResponse.json({ error: 'cap', regions: existing.length }, { status: 400 });
    }

    await db.insert(userRegions).values({ userId: user.id, cityName: city, latitude: lat, longitude: lng, radiusMiles: radius });
    return NextResponse.json({ ok: true });
  }

  try {
    // Auto-create the test user if missing so tests can call /api/test/seed
    // before /api/test/login. Login is idempotent, so the order no longer
    // matters in test setup.
    let user = await db.query.users.findFirst({
      where: eq(users.email, TEST_EMAIL),
    });

    if (!user) {
      const [created] = await db
        .insert(users)
        .values({
          email: TEST_EMAIL,
          name: TEST_NAME,
          gmailEnabled: true,
          spotifyEnabled: true,
        })
        .returning();
      user = created!;
    }

    // Clean existing test user data in FK order. Announcements must be
    // deleted BEFORE shows because the cleanup_orphaned_venue trigger fires
    // on show delete and tries to drop venues with no shows — which would
    // fail FK if announcements still reference them.
    const userShows = await db.query.shows.findMany({ where: eq(shows.userId, user.id) });
    for (const s of userShows) {
      await db.delete(showPerformers).where(eq(showPerformers.showId, s.id));
      await db.delete(showAnnouncementLinks).where(eq(showAnnouncementLinks.showId, s.id));
    }
    await db.delete(userDigestEntries).where(eq(userDigestEntries.userId, user.id));
    await db.delete(userVenueFollows).where(eq(userVenueFollows.userId, user.id));
    // Artist follows leak across tests otherwise (the seed never inserts
    // any, so every test should start with an empty artists follow graph).
    await db.delete(userPerformerFollows).where(eq(userPerformerFollows.userId, user.id));
    await db.delete(userRegions).where(eq(userRegions.userId, user.id));
    // Announcements are shared across worker users; only the unworked
    // call (globalSetup or dev) is allowed to wipe them.
    if (!isWorkerSeed) {
      await db.delete(announcements);
    }
    await db.delete(shows).where(eq(shows.userId, user.id));

    // Insert venues
    const venueMap = new Map<string, string>();
    for (const v of VENUES) {
      const [inserted] = await db.insert(venues).values(v).onConflictDoNothing().returning();
      if (inserted) {
        venueMap.set(v.name, inserted.id);
      } else {
        const existing = await db.query.venues.findFirst({
          where: eq(venues.name, v.name),
        });
        if (existing) venueMap.set(v.name, existing.id);
      }
    }

    // Insert performers
    const performerMap = new Map<string, string>();
    for (const p of PERFORMERS) {
      const [inserted] = await db.insert(performers).values(p).onConflictDoNothing().returning();
      if (inserted) {
        performerMap.set(p.name, inserted.id);
        continue;
      }
      // Conflict — typically the unique TM-attraction-id index. Look up by TM
      // ID first (the stable identity) so a row whose `name` was mutated by
      // an earlier test (e.g. the artist-detail "inline rename" spec, which
      // can leak "Radiohead (renamed)" into the table if it crashes between
      // rename and restore) is still found, then heal the name back to the
      // canonical seed value so the test fixtures render predictably.
      let existing: { id: string; name: string } | undefined;
      // PERFORMERS is `as const` so only entries with the field have it on
      // their literal type — narrow before reading.
      const tmId = 'ticketmasterAttractionId' in p ? p.ticketmasterAttractionId : null;
      if (tmId) {
        existing = await db.query.performers.findFirst({
          where: eq(performers.ticketmasterAttractionId, tmId),
          columns: { id: true, name: true },
        });
      }
      if (!existing) {
        existing = await db.query.performers.findFirst({
          where: eq(performers.name, p.name),
          columns: { id: true, name: true },
        });
      }
      if (existing) {
        if (existing.name !== p.name) {
          await db
            .update(performers)
            .set({ name: p.name })
            .where(eq(performers.id, existing.id));
        }
        performerMap.set(p.name, existing.id);
      }
    }

    // Insert shows with performers
    let showCount = 0;
    const insertedShowIds: string[] = [];
    for (const s of SHOWS) {
      const venueId = venueMap.get(s.venueName);
      if (!venueId) continue;

      const productionName =
        s.kind === 'theatre' ? s.productionName ?? s.headliner : s.productionName ?? null;

      // Build setlists map from performer IDs so the per-performer UI works.
      const setlistsMap: PerformerSetlistsMap = {};
      if (s.setlist?.length && s.kind !== 'theatre') {
        const headlinerId = performerMap.get(s.headliner);
        if (headlinerId) setlistsMap[headlinerId] = singleMainSet(s.setlist);
      }
      if (s.supportSetlist?.length && s.support?.[0]) {
        const supportId = performerMap.get(s.support[0]);
        if (supportId) setlistsMap[supportId] = singleMainSet(s.supportSetlist);
      }

      const [show] = await db.insert(shows).values({
        userId: user.id,
        kind: s.kind,
        state: s.state,
        venueId,
        date: s.date,
        endDate: s.endDate ?? null,
        seat: s.seat ?? null,
        pricePaid: s.pricePaid ?? null,
        ticketCount: s.ticketCount ?? 1,
        tourName: s.tourName ?? null,
        productionName,
        setlist: s.setlist ?? null,
        setlists: Object.keys(setlistsMap).length > 0 ? setlistsMap : null,
        notes: s.notes ?? null,
      }).returning();

      if (!show) continue;
      showCount++;
      insertedShowIds.push(show.id);

      // Headliner — skipped for theatre (production goes on shows.productionName)
      if (s.kind !== 'theatre') {
        const headlinerId = performerMap.get(s.headliner);
        if (headlinerId) {
          await db.insert(showPerformers).values({
            showId: show.id,
            performerId: headlinerId,
            role: 'headliner',
            sortOrder: 0,
          }).onConflictDoNothing();
        }
      }

      // Support acts
      if (s.support) {
        for (let i = 0; i < s.support.length; i++) {
          const supportId = performerMap.get(s.support[i]!);
          if (supportId) {
            await db.insert(showPerformers).values({
              showId: show.id,
              performerId: supportId,
              role: s.kind === 'theatre' ? 'cast' : 'support',
              sortOrder: i + 1,
            }).onConflictDoNothing();
          }
        }
      }
    }

    // Insert preferences
    await db.insert(userPreferences).values({
      userId: user.id,
      theme: 'dark',
      compactMode: false,
      emailNotifications: true,
      pushNotifications: true,
      acceptedAiAt: new Date(),
    }).onConflictDoUpdate({
      // Already answered, so tests of the AI features don't each meet the
      // question; a test that turned it off mustn't leave it off.
      target: userPreferences.userId,
      set: { acceptedAiAt: new Date() },
    });

    // Insert regions
    await db.insert(userRegions).values([
      { userId: user.id, cityName: 'New York', latitude: 40.7128, longitude: -74.006, radiusMiles: 30, active: true },
      { userId: user.id, cityName: 'Brooklyn', latitude: 40.6782, longitude: -73.9442, radiusMiles: 10, active: true },
    ]);

    // Follow 3 venues (unless ?noFollows=1, which reproduces the
    // shows-but-no-follow-graph state where GetStartedHub renders).
    const followVenues = noFollows
      ? []
      : ['Madison Square Garden', 'Brooklyn Steel', 'The Beacon Theatre', 'Radio City Music Hall'];
    for (const name of followVenues) {
      const vid = venueMap.get(name);
      if (vid) {
        await db.insert(userVenueFollows).values({ userId: user.id, venueId: vid }).onConflictDoNothing();
      }
    }

    // Insert announcements at followed venues — only for the unworked
    // (global) seed call. Worker seeds skip this so concurrent calls
    // don't insert duplicates (the announcements table has no unique
    // key to dedupe on).
    if (!isWorkerSeed) {
      const msgId = venueMap.get('Madison Square Garden')!;
      const bsId = venueMap.get('Brooklyn Steel')!;
      const btId = venueMap.get('The Beacon Theatre')!;

      // Build a 90-night Hamilton run for testing run-card rendering.
      //
      // Anchored to *today*, deliberately starting a few days in the past so
      // the fixture also exercises the in-progress-run case (first night gone,
      // run still going). It used to be the hardcoded '2026-08-01', which
      // silently expired on 2026-08-02 and left two E2E shards permanently red
      // — a fixture whose validity depends on the wall clock will always rot,
      // so keep this relative.
      const hamiltonDates: string[] = [];
      const hamStart = new Date();
      hamStart.setUTCHours(0, 0, 0, 0);
      hamStart.setUTCDate(hamStart.getUTCDate() - 3);
      for (let i = 0; i < 90; i++) {
        // UTC throughout — hamStart is normalised to UTC midnight, so mixing in
        // local getDate()/setDate() would shift the whole run by a day in any
        // negative-offset timezone.
        const d = new Date(hamStart);
        d.setUTCDate(hamStart.getUTCDate() + i);
        hamiltonDates.push(d.toISOString().slice(0, 10));
      }
      const radioCityId = venueMap.get('Radio City Music Hall')!;

      // Two non-followed nearby venues so Near You has data to render.
      const irvingPlazaId = venueMap.get('Irving Plaza');
      const comedyCellarId = venueMap.get('The Comedy Cellar');

      // Single-night announcements are anchored to `fromNow()` for the same
      // reason the Hamilton run above is: every discover feed filters on
      // `showDate >= CURRENT_DATE OR runEndDate >= CURRENT_DATE`, so a
      // hardcoded date drops the row out of the feed the day after it passes.
      // Bon Iver ('2026-08-15') and Alvvays ('2026-07-22') were the only two
      // rows carrying a ticketUrl, and when they elapsed the kind-alignment
      // spec lost its "row with a ticket link" and went permanently red.
      // Each date is bound once so the four date fields can't disagree if the
      // seed runs across midnight. Offsets keep the original relative order.
      const alvvaysDate = fromNow(7);
      const meghanDate = fromNow(14);
      const bonIverDate = fromNow(18);
      const fleetFoxesDate = fromNow(25);
      const trevorNoahDate = fromNow(32);
      const mitskiDate = fromNow(45);
      const bigThiefDate = fromNow(90);
      const samMorrilDate = fromNow(10);

      await db.insert(announcements).values([
        // A mix of rows with and without ticketUrl so the feed exercises
        // both action-column states (real Ticketmaster link vs. hidden
        // placeholder keeping Watch/Calendar aligned).
        { venueId: msgId, kind: 'concert', headliner: 'Bon Iver', support: ['Big Thief'], showDate: bonIverDate, runStartDate: bonIverDate, runEndDate: bonIverDate, performanceDates: [bonIverDate], onSaleStatus: 'on_sale', source: 'ticketmaster', ticketUrl: 'https://www.ticketmaster.com/event/e2e-bon-iver' },
        { venueId: msgId, kind: 'comedy', headliner: 'Trevor Noah', showDate: trevorNoahDate, runStartDate: trevorNoahDate, runEndDate: trevorNoahDate, performanceDates: [trevorNoahDate], onSaleStatus: 'announced', source: 'ticketmaster' },
        { venueId: bsId, kind: 'concert', headliner: 'Alvvays', support: ['Men I Trust'], showDate: alvvaysDate, runStartDate: alvvaysDate, runEndDate: alvvaysDate, performanceDates: [alvvaysDate], onSaleStatus: 'on_sale', source: 'ticketmaster', ticketUrl: 'https://www.ticketmaster.com/event/e2e-alvvays' },
        { venueId: msgId, kind: 'concert', headliner: 'Fleet Foxes', showDate: fleetFoxesDate, runStartDate: fleetFoxesDate, runEndDate: fleetFoxesDate, performanceDates: [fleetFoxesDate], onSaleStatus: 'sold_out', source: 'ticketmaster' },
        { venueId: msgId, kind: 'concert', headliner: 'Meghan Trainor', support: ['Icona Pop'], showDate: meghanDate, runStartDate: meghanDate, runEndDate: meghanDate, performanceDates: [meghanDate], onSaleStatus: 'cancelled', source: 'ticketmaster' },
        { venueId: btId, kind: 'concert', headliner: 'Big Thief', support: ['Adrianne Lenker'], showDate: bigThiefDate, runStartDate: bigThiefDate, runEndDate: bigThiefDate, performanceDates: [bigThiefDate], onSaleStatus: 'announced', source: 'ticketmaster' },
        // Multi-night theatre run — exercises the run-card UI path
        {
          venueId: radioCityId,
          kind: 'theatre',
          headliner: 'Hamilton',
          productionName: 'Hamilton',
          showDate: hamiltonDates[0]!,
          runStartDate: hamiltonDates[0]!,
          runEndDate: hamiltonDates[hamiltonDates.length - 1]!,
          performanceDates: hamiltonDates,
          onSaleStatus: 'on_sale',
          source: 'ticketmaster',
        },
        // Nearby (non-followed) venues so the Near You tab has data.
        ...(irvingPlazaId ? [{ venueId: irvingPlazaId, kind: 'concert' as const, headliner: 'Mitski', showDate: mitskiDate, runStartDate: mitskiDate, runEndDate: mitskiDate, performanceDates: [mitskiDate], onSaleStatus: 'on_sale' as const, source: 'ticketmaster' as const }] : []),
        ...(comedyCellarId ? [{ venueId: comedyCellarId, kind: 'comedy' as const, headliner: 'Sam Morril', showDate: samMorrilDate, runStartDate: samMorrilDate, runEndDate: samMorrilDate, performanceDates: [samMorrilDate], onSaleStatus: 'on_sale' as const, source: 'ticketmaster' as const }] : []),
      ]);
    }

    // Seed the "New for you" (digest) tab snapshot for this user. In prod
    // the daily digest job writes these rows; here we materialize a small
    // snapshot directly from existing announcements at the user's followed
    // venues so Playwright can exercise the tab without running the job.
    // Runs for worker seeds too (they reuse the global seed's shared
    // announcements) — keyed by (user_id, announcement_id) so it's
    // idempotent across concurrent worker calls.
    if (!noFollows) {
      const followedVenueIds = followVenues
        .map((name) => venueMap.get(name))
        .filter((v): v is string => Boolean(v));
      if (followedVenueIds.length > 0) {
        const digestAnnouncements = await db
          .select({ id: announcements.id })
          .from(announcements)
          .where(inArray(announcements.venueId, followedVenueIds))
          .orderBy(announcements.showDate)
          .limit(6);
        // Spread the rows across all three reason buckets so the tab renders
        // every section header ("At venues you follow" / "By artists you
        // follow" / "Near you"). Reason is just stored data the feed groups
        // on; the announcements themselves are all at followed venues, which
        // are guaranteed to exist for both worker and global seeds.
        const REASONS = ['venue', 'venue', 'venue', 'artist', 'region', 'region'] as const;
        if (digestAnnouncements.length > 0) {
          await db
            .insert(userDigestEntries)
            .values(
              digestAnnouncements.map((a, index) => ({
                userId: user.id,
                announcementId: a.id,
                reason: REASONS[index] ?? 'venue',
                onSaleSoon: index === 0,
                position: index,
              })),
            )
            .onConflictDoNothing();
        }
      }
    }

    // Rebuild the song-index for this user's just-inserted shows so
    // the Phase 2 Songs surface has data. Scoping by showIds keeps
    // parallel workers from re-indexing each other's rows.
    if (insertedShowIds.length > 0) {
      await runSongIndexRebuild({ showIds: insertedShowIds });
    }

    return NextResponse.json({
      ok: true,
      seeded: {
        venues: venueMap.size,
        performers: performerMap.size,
        shows: showCount,
        announcements: isWorkerSeed ? 0 : 7,
        regions: 2,
        followedVenues: followVenues.length,
      },
      worker,
    });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
