/**
 * The demo account against real Postgres: seeding, the daily refresh, and
 * the read-only rule every visitor's session runs under.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/demo.integration.test.ts
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { and, eq, inArray } from 'drizzle-orm';
import {
  announcements,
  db,
  pgClient,
  performers,
  showPerformers,
  shows,
  userPerformerFollows,
  userRegions,
  users,
  venues,
} from '@showbook/db';
import { AI_CONSENT_REQUIRED_MESSAGE, DEMO_USER_ID } from '@showbook/shared';
import { DemoReadOnlyError, ensureDemoUser } from '../demo';
import { DEMO_ARTISTS, DEMO_FOLLOWED_ARTISTS, DEMO_MIN_UPCOMING, DEMO_SHOWS, demoShowsOn } from '../demo-data';
import { appRouter } from '../root';
import { getUserAccess, musicServices } from '../user-access';
import { APPLE_ENV } from './_fake-apple-music';
import { callerFor, withTimeout } from './_test-helpers';

const savedFlag = process.env.SHOWBOOK_DEMO_ENABLED;
/** Noon in San Francisco, so the day is the same there and in UTC. */
const on = (day: string) => new Date(`${day}T20:00:00Z`);
const LISTING_IDS = [1, 2, 3].map((n) => `00000000-0000-4000-8000-0000000fe00${n}`);
const IMPOSTOR_MBID = '936a1d22-e8c4-4940-876e-09b47190d571';
const demoShows = () => db.select().from(shows).where(eq(shows.userId, DEMO_USER_ID));

describe('demo account', () => {
  before(async () => {
    process.env.SHOWBOOK_DEMO_ENABLED = '1';
    await db.delete(users).where(eq(users.id, DEMO_USER_ID));
  });

  after(async () => {
    if (savedFlag === undefined) delete process.env.SHOWBOOK_DEMO_ENABLED;
    else process.env.SHOWBOOK_DEMO_ENABLED = savedFlag;
    await withTimeout(10_000, async () => {
      await db.delete(announcements).where(inArray(announcements.id, LISTING_IDS));
      await db.delete(users).where(eq(users.id, DEMO_USER_ID));
      await pgClient.end({ timeout: 5 });
    });
  });

  it('seeds once when two visitors arrive together', async () => {
    const now = on('2027-01-01');
    await Promise.all([ensureDemoUser({ now }), ensureDemoUser({ now })]);
    assert.equal((await demoShows()).length, DEMO_SHOWS.length);
    const regions = await db.select().from(userRegions).where(eq(userRegions.userId, DEMO_USER_ID));
    assert.equal(regions.length, 1);
  });

  it('keeps real dates and moves shows on as they pass', async () => {
    const fetched = { sections: [{ kind: 'set' as const, songs: [{ title: 'Ashes of American Flags' }] }] };
    const wilco = DEMO_SHOWS.find((s) => s.headliner === 'Wilco')!;
    const phoebe = DEMO_SHOWS.find((s) => s.headliner === 'Phoebe Bridgers')!;
    const stored = async (id: string) =>
      (await db.select().from(shows).where(eq(shows.id, id)))[0]!;
    const phoebeBefore = await stored(phoebe.id);
    const artistId = async (name: string) =>
      (await db.select().from(performers).where(eq(performers.name, name)))[0]!.id;
    const wilcoId = await artistId('Wilco');
    const openerId = await artistId('Alex G');

    // The nightly jobs add the openers' sets and the setlists of new past shows.
    await db.update(shows).set({ setlists: { [wilcoId]: fetched } }).where(eq(shows.id, wilco.id));
    await db
      .update(shows)
      .set({ setlists: { ...phoebeBefore.setlists, [openerId]: fetched, gone: fetched } })
      .where(eq(shows.id, phoebe.id));

    await ensureDemoUser({ now: on('2027-05-11') });
    const rows = new Map((await demoShows()).map((s) => [s.id, s]));
    for (const show of demoShowsOn('2027-05-11')) {
      assert.equal(rows.get(show.id)?.date, show.date, show.id);
      assert.equal(rows.get(show.id)?.state, show.state, show.id);
    }
    assert.equal(rows.get(wilco.id)?.state, 'past');
    assert.deepEqual(rows.get(wilco.id)?.setlists, { [wilcoId]: fetched });
    assert.deepEqual(rows.get(phoebe.id)?.setlists, { ...phoebeBefore.setlists, [openerId]: fetched });
    const giants = DEMO_SHOWS.find((s) => s.headliner === 'They Might Be Giants')!;
    assert.equal(rows.has(giants.id), false, 'a watched show drops off after its date');
  });

  it('fills in real listings when few shows are left ahead', async () => {
    const [fillmore] = await db.select().from(venues).where(eq(venues.name, 'The Fillmore'));
    const artists = await db
      .select()
      .from(performers)
      .where(inArray(performers.name, ['Jack White', 'Khruangbin', 'The National']));
    const listing = (n: number, showDate: string, runEndDate = showDate) => ({
      id: LISTING_IDS[n]!,
      venueId: fillmore!.id,
      kind: 'concert' as const,
      headliner: artists[n]!.name,
      headlinerPerformerId: artists[n]!.id,
      showDate,
      runEndDate,
      onSaleStatus: 'on_sale' as const,
      source: 'ticketmaster' as const,
      ticketUrl: `https://www.ticketmaster.com/x/event/${n}`,
      supportPerformerIds: n === 0 ? [artists[1]!.id] : null,
    });
    await db.insert(announcements).values([
      listing(0, '2031-02-01'),
      listing(1, '2031-02-02', '2031-02-05'),
      { ...listing(2, '2031-02-03'), onSaleStatus: 'cancelled' as const },
    ]);

    await ensureDemoUser({ now: on('2031-01-15') });
    const ahead = (await demoShows()).filter((s) => s.state !== 'past');
    const ours = ahead.filter((s) => LISTING_IDS.includes(s.id));
    assert.deepEqual(
      ours.map((s) => [s.id, s.state, s.date]),
      [[LISTING_IDS[0], 'watching', '2031-02-01']],
    );
    assert.equal(ours[0]!.ticketUrl, 'https://www.ticketmaster.com/x/event/0');
    const cast = await db.select().from(showPerformers).where(eq(showPerformers.showId, ours[0]!.id));
    assert.deepEqual(cast.map((c) => c.role).sort(), ['headliner', 'support']);
    assert.deepEqual(await callerFor(DEMO_USER_ID).discover.watchedAnnouncementIds(), [LISTING_IDS[0]]);
    assert.ok(ahead.length <= DEMO_MIN_UPCOMING);

    // The show is moved, its headliner changes and its opener is replaced.
    const [jack, khruangbin, national] = ['Jack White', 'Khruangbin', 'The National'].map(
      (name) => artists.find((a) => a.name === name)!.id,
    );
    for (const [day, headliner, supports] of [
      ['2031-01-16', jack, [national, khruangbin]],
      ['2031-01-17', national, [jack]],
      ['2031-01-18', national, []],
    ] as const) {
      await db
        .update(announcements)
        .set({
          showDate: '2031-02-04',
          runEndDate: '2031-02-04',
          ticketUrl: 'https://www.ticketmaster.com/x/event/moved',
          headlinerPerformerId: headliner!,
          supportPerformerIds: supports.map((id) => id!),
        })
        .where(eq(announcements.id, LISTING_IDS[0]!));
      await ensureDemoUser({ now: on(day) });
      const moved = (await demoShows()).find((s) => s.id === LISTING_IDS[0]);
      assert.equal(moved?.date, '2031-02-04');
      assert.equal(moved?.ticketUrl, 'https://www.ticketmaster.com/x/event/moved');
      const bill = await db
        .select({ id: showPerformers.performerId, role: showPerformers.role })
        .from(showPerformers)
        .where(eq(showPerformers.showId, LISTING_IDS[0]!))
        .orderBy(showPerformers.sortOrder);
      assert.deepEqual(bill, [
        { id: headliner, role: 'headliner' },
        ...supports.map((id) => ({ id, role: 'support' })),
      ]);
    }
    await db
      .update(announcements)
      .set({ onSaleStatus: 'cancelled' })
      .where(eq(announcements.id, LISTING_IDS[0]!));

    const isShown = async (day: string) => {
      await ensureDemoUser({ now: on(day) });
      return (await demoShows()).some((s) => s.id === LISTING_IDS[0]);
    };
    assert.equal(await isShown('2031-01-19'), false);
    await db
      .update(announcements)
      .set({ onSaleStatus: 'on_sale' })
      .where(eq(announcements.id, LISTING_IDS[0]!));
    assert.equal(await isShown('2031-02-04'), true);
    assert.equal(await isShown('2031-02-05'), false);
  });

  it('stores the cast and follows exactly as listed', async () => {
    const extra = await db.select().from(performers).where(eq(performers.name, 'Turnstile'));
    await db
      .insert(userPerformerFollows)
      .values({ userId: DEMO_USER_ID, performerId: extra[0]!.id })
      .onConflictDoNothing();
    await ensureDemoUser({ now: on('2027-01-01') });
    const cast = await db
      .select()
      .from(showPerformers)
      .innerJoin(shows, eq(shows.id, showPerformers.showId))
      .where(eq(shows.userId, DEMO_USER_ID));
    const expected = DEMO_SHOWS.reduce((n, s) => n + (s.headliner ? 1 : 0) + (s.support?.length ?? 0), 0);
    assert.equal(cast.length, expected);
    const follows = await db
      .select()
      .from(userPerformerFollows)
      .where(eq(userPerformerFollows.userId, DEMO_USER_ID));
    assert.equal(follows.length, DEMO_FOLLOWED_ARTISTS.length);
  });

  it("never uses another artist's row that has the same name", async (t) => {
    const mbid = DEMO_ARTISTS.Turnstile!;
    await db.delete(users).where(eq(users.id, DEMO_USER_ID));
    await db.delete(performers).where(eq(performers.name, 'Turnstile'));
    const [impostor] = await db
      .insert(performers)
      .values({ name: 'Turnstile', musicbrainzId: IMPOSTOR_MBID })
      .returning();
    t.after(() => db.delete(performers).where(eq(performers.id, impostor!.id)));
    await ensureDemoUser({ now: on('2027-01-01'), force: true });
    const cast = await db
      .select({ mbid: performers.musicbrainzId })
      .from(showPerformers)
      .innerJoin(shows, eq(shows.id, showPerformers.showId))
      .innerJoin(performers, eq(performers.id, showPerformers.performerId))
      .where(and(eq(shows.userId, DEMO_USER_ID), eq(performers.name, 'Turnstile')));
    assert.deepEqual(cast, [{ mbid }]);
  });

  it('gives a name-only row its id, and replaces a cast that changed', async () => {
    const named = and(eq(performers.name, 'Alex G'), eq(performers.musicbrainzId, DEMO_ARTISTS['Alex G']!));
    await db.update(performers).set({ musicbrainzId: null }).where(named);
    const phoebe = DEMO_SHOWS.find((s) => s.headliner === 'Phoebe Bridgers')!;
    const [stranger] = await db.select().from(performers).where(eq(performers.name, 'Wilco'));
    await db
      .insert(showPerformers)
      .values({ showId: phoebe.id, performerId: stranger!.id, role: 'headliner', sortOrder: 0 });
    await ensureDemoUser({ now: on('2027-01-01'), force: true });
    const cast = await db
      .select({ name: performers.name, role: showPerformers.role })
      .from(showPerformers)
      .innerJoin(performers, eq(performers.id, showPerformers.performerId))
      .where(eq(showPerformers.showId, phoebe.id))
      .orderBy(showPerformers.sortOrder);
    assert.deepEqual(cast, [
      { name: 'Phoebe Bridgers', role: 'headliner' },
      { name: 'Alex G', role: 'support' },
    ]);
    assert.equal((await db.select().from(performers).where(named)).length, 1);
  });

  it('picks up an edited list the same day', async () => {
    const now = on('2027-01-01');
    await db
      .update(shows)
      .set({ notes: 'old words', sourceRefs: { demoDay: '2027-01-01', demoList: 'earlier' } })
      .where(eq(shows.id, DEMO_SHOWS[0]!.id));
    await ensureDemoUser({ now });
    const [row] = await db.select().from(shows).where(eq(shows.id, DEMO_SHOWS[0]!.id));
    assert.equal(row!.notes, DEMO_SHOWS[0]!.notes);
  });

  it('uses the artist rows the catalog already has', async () => {
    const rows = await db.select().from(performers).where(eq(performers.name, 'RÜFÜS DU SOL'));
    assert.equal(rows.length, 1);
    await ensureDemoUser({ now: on('2027-01-01'), force: true });
    const again = await db.select().from(performers).where(eq(performers.name, 'RÜFÜS DU SOL'));
    assert.equal(again.length, rows.length);
  });

  it('answers queries', async () => {
    const list = await callerFor(DEMO_USER_ID).shows.list({});
    assert.equal(list.length, DEMO_SHOWS.length);
  });

  it('refuses every protected mutation before it runs', async () => {
    const procedures = Object.entries(
      (appRouter as unknown as { _def: { procedures: Record<string, { _def: { type: string } }> } })._def
        .procedures,
    );
    const mutations = procedures.filter(([, p]) => p._def.type === 'mutation').map(([path]) => path);
    assert.ok(mutations.length > 50);
    const caller = callerFor(DEMO_USER_ID) as unknown as Record<
      string,
      Record<string, (input?: unknown) => Promise<unknown>>
    >;
    // Admin procedures that live outside the admin router.
    const adminElsewhere = [
      'eval.deleteSpecialEventRule',
      'eval.rerunShow',
      'eval.upsertSpecialEventRule',
      'venues.saveScrapeConfig',
    ];
    const isAdminPath = (path: string) => path.startsWith('admin.') || adminElsewhere.includes(path);
    const ran: string[] = [];
    for (const path of mutations) {
      const [router, name] = path.split('.') as [string, string];
      const err = await caller[router]![name]!(undefined).then(
        () => null,
        (e: unknown) => e,
      );
      // Admin procedures refuse everyone but an operator, demo or not.
      const refused =
        err instanceof DemoReadOnlyError ||
        (isAdminPath(path) && err instanceof TRPCError && err.code === 'FORBIDDEN');
      if (!refused) ran.push(path);
    }
    // The two lookups behind Add write nothing (DEMO_LOOKUPS), and public
    // client telemetry writes a log line, not a row.
    assert.deepEqual(ran.sort(), [
      'enrichment.fetchTMEventByUrl',
      'enrichment.parseChat',
      'telemetry.logEvent',
    ]);
  });

  it('sends nothing to AI for an app that does not say the visitor agreed', async () => {
    // Its yes can't be saved on the shared account, so it comes with the call.
    await assert.rejects(
      callerFor(DEMO_USER_ID).enrichment.parseChat({ freeText: 'Radiohead at MSG' }),
      (err: unknown) =>
        err instanceof TRPCError &&
        err.code === 'PRECONDITION_FAILED' &&
        err.message === AI_CONSENT_REQUIRED_MESSAGE,
    );
  });

  it('never has Gmail, Spotify or Apple Music, whatever the switches say', async (t) => {
    const saved = Object.keys(APPLE_ENV).map((name) => [name, process.env[name]] as const);
    t.after(() => {
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });
    Object.assign(process.env, APPLE_ENV);
    await db
      .update(users)
      .set({ gmailEnabled: true, spotifyEnabled: true })
      .where(eq(users.id, DEMO_USER_ID));
    assert.deepEqual(await getUserAccess(DEMO_USER_ID), {
      approved: true,
      gmail: false,
      spotify: false,
      appleMusic: false,
    });
    const demoServices = musicServices({ id: DEMO_USER_ID, spotifyEnabled: true });
    const otherServices = musicServices({ id: 'someone-else', spotifyEnabled: true });
    assert.deepEqual(
      [demoServices.spotify.available, demoServices.appleMusic.available],
      [false, false],
    );
    assert.deepEqual(
      [otherServices.spotify.available, otherServices.appleMusic.available],
      [true, true],
    );
  });

  it('ends its sessions when the demo is switched off', async () => {
    delete process.env.SHOWBOOK_DEMO_ENABLED;
    await assert.rejects(
      callerFor(DEMO_USER_ID).shows.list({}),
      (err) => err instanceof TRPCError && err.code === 'UNAUTHORIZED',
    );
    assert.equal((await getUserAccess(DEMO_USER_ID))?.approved, false);
    process.env.SHOWBOOK_DEMO_ENABLED = '1';
  });
});
