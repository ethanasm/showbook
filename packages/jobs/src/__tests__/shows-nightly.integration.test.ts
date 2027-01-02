/**
 * Integration test for runShowsNightly's two date rules: ticketed shows become
 * past, and watched shows are deleted, only once their LAST day is behind us.
 *
 * Run with:
 *   pnpm --filter @showbook/jobs test:integration
 */
import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, enrichmentQueue, performances, performers, showPerformers, showSchedules, users, shows, venues, sql } from '@showbook/db';
import { and, eq, inArray, like } from 'drizzle-orm';
import { recordPerformance } from '@showbook/api';
import { instantInZone } from '@showbook/shared';
import { runShowsNightly } from '../shows-nightly';

const PREFIX = 'eea00a11';
const USER = `${PREFIX}-1111-4111-8111-111111111111`;
const VENUE = `${PREFIX}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;
const ACT = `${PREFIX}-cccc-4ccc-8ccc-ccccccccccc1`;

async function cleanup(): Promise<void> {
  const p = `${PREFIX}%`;
  await db.delete(shows).where(eq(shows.userId, USER));
  await db.delete(performers).where(eq(performers.id, ACT));
  await db.delete(venues).where(like(sql`${venues.id}::text`, p));
  await db.delete(users).where(like(users.id, p));
}

describe('runShowsNightly', () => {
  before(cleanup);
  after(cleanup);

  it('waits for the last day of a festival before ending or deleting it', async () => {
    const day = (offset: number) => sql`CURRENT_DATE + ${offset}::int`;
    await db.transaction(async (tx) => {
      await tx.insert(users).values({ id: USER, name: 'N', email: `${PREFIX}@test.local` });
      await tx.insert(venues).values({ id: VENUE, name: 'Park', city: 'NYC', country: 'US', timeZone: 'America/New_York' });
      const base = { userId: USER, venueId: VENUE, ticketCount: 1 };
      const cases = [
        { tag: 'running', start: -1, end: 1 },
        { tag: 'last-day', start: -2, end: 0 },
        { tag: 'over', start: -3, end: -1 },
        { tag: 'one-night', start: -1, end: null },
        { tag: 'tonight', start: 0, end: null },
        // A closing night saved with a play says nothing about the user's night.
        { tag: 'play', start: -1, end: 60 },
      ];
      await tx.insert(shows).values(
        cases.flatMap(({ tag, start, end }) =>
          (['ticketed', 'watching'] as const).map((state) => ({
            ...base,
            kind: tag === 'play' ? ('theatre' as const) : ('festival' as const),
            state,
            productionName: `${state} ${tag}`,
            date: day(start),
            endDate: end === null ? null : day(end),
          })),
        ),
      );
    });

    // 5 AM in New York on the day Postgres calls today.
    const [{ today }] = await db.execute<{ today: string }>(sql`SELECT CURRENT_DATE::text AS today`);
    await runShowsNightly(instantInZone(today, '05:00', 'America/New_York'));

    const rows = await db
      .select({ name: shows.productionName, state: shows.state })
      .from(shows)
      .where(eq(shows.userId, USER));
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.name, r.state])), {
      'ticketed running': 'ticketed',
      'ticketed last-day': 'ticketed',
      'ticketed over': 'past',
      'ticketed one-night': 'past',
      'ticketed tonight': 'ticketed',
      'ticketed play': 'past',
      'watching running': 'watching',
      'watching last-day': 'watching',
      'watching tonight': 'watching',
    });
  });

  describe('by the venue clock', () => {
    // Long ago, so that the jobs' clock reaches nobody else's rows.
    const LA = 'America/Los_Angeles';
    const NIGHT = '2001-06-04';
    const la = (date: string, time: string) => instantInZone(date, time, LA);

    async function seed(
      venue: Partial<typeof venues.$inferInsert>,
      names: string[],
      show: Partial<typeof shows.$inferInsert> = {},
    ) {
      await db.transaction(async (tx) => {
        await tx.insert(users).values({ id: USER, name: 'N', email: `${PREFIX}@test.local` });
        await tx.insert(venues).values({ id: VENUE, name: 'Club', city: 'Los Angeles', country: 'US', ...venue });
        await tx.insert(shows).values(
          names.flatMap((name) =>
            (['ticketed', 'watching'] as const).map((state) => ({
              userId: USER,
              venueId: VENUE,
              kind: 'comedy' as const,
              state,
              productionName: `${state} ${name}`,
              date: NIGHT,
              ...show,
            })),
          ),
        );
      });
    }
    const states = async () =>
      Object.fromEntries(
        (
          await db
            .select({ name: shows.productionName, state: shows.state })
            .from(shows)
            .where(eq(shows.userId, USER))
        ).map((r) => [r.name, r.state]),
      );
    const KEPT = { 'ticketed late': 'ticketed', 'watching late': 'watching' };

    beforeEach(cleanup);

    it('keeps a late Los Angeles show through UTC midnight and local midnight', async () => {
      // No zone stored: the job works it out from the coordinates first.
      await seed({ latitude: 34.05, longitude: -118.24 }, ['late']);
      for (const now of [
        new Date('2001-06-05T00:30:00Z'), // 5:30 PM, before the doors
        la('2001-06-05', '00:15'),
        la('2001-06-05', '03:59'),
      ]) {
        await runShowsNightly(now);
        assert.deepEqual(await states(), KEPT, now.toISOString());
      }
      const [venue] = await db.select({ zone: venues.timeZone }).from(venues).where(eq(venues.id, VENUE));
      assert.equal(venue.zone, LA);

      await runShowsNightly(la('2001-06-05', '04:00'));
      assert.deepEqual(await states(), { 'ticketed late': 'past' });
      // And again: nothing left to do.
      await runShowsNightly(la('2001-06-05', '04:00'));
      assert.deepEqual(await states(), { 'ticketed late': 'past' });
    });

    it('waits for the day to end everywhere when the zone is unknown', async () => {
      await seed({}, ['late']);
      await runShowsNightly(new Date('2001-06-05T15:59:00Z'));
      assert.deepEqual(await states(), KEPT);
      await runShowsNightly(new Date('2001-06-05T16:00:00Z'));
      assert.deepEqual(await states(), { 'ticketed late': 'past' });
    });

    it('looks up no setlist for a show that was cancelled', async () => {
      await seed({ timeZone: LA }, ['on', 'off'], { kind: 'concert' });
      await db.insert(performers).values({ id: ACT, name: 'Nightly Act' }).onConflictDoNothing();
      const tickets = await db.select().from(shows).where(and(eq(shows.userId, USER), eq(shows.state, 'ticketed')));
      await db.insert(showPerformers).values(tickets.map((s) => ({ showId: s.id, performerId: ACT, role: 'headliner' as const, sortOrder: 0 })));
      const on = tickets.find((s) => s.productionName === 'ticketed on')!;
      const off = tickets.find((s) => s.productionName === 'ticketed off')!;
      await db.update(shows).set({ ticketStatus: 'cancelled' }).where(eq(shows.id, off.id));
      await runShowsNightly(la('2001-06-10', '12:00'));
      await runShowsNightly(la('2001-06-11', '12:00'));
      const queue = await db.select({ id: enrichmentQueue.showId }).from(enrichmentQueue).where(inArray(enrichmentQueue.showId, [on.id, off.id]));
      assert.deepEqual(queue, [{ id: on.id }]);
      assert.deepEqual(await states(), { 'ticketed on': 'past', 'ticketed off': 'past' });
    });

    it('never ends a watch with no date', async () => {
      await seed({ timeZone: LA }, ['late'], { date: null });
      await runShowsNightly(la('2001-12-01', '12:00'));
      assert.deepEqual(await states(), KEPT);
    });

    it('follows the performance: its known end, a later date, a postponement', async () => {
      await seed({ timeZone: LA }, ['late']);
      const base = { source: 'test', sourceId: `${PREFIX}-p`, venueId: VENUE, localDate: NIGHT, localTime: '23:00', timeZone: LA };
      const first = await recordPerformance(db, { ...base, endsAt: la('2001-06-05', '06:00') });
      assert.equal(first.startsAt?.toISOString(), la(NIGHT, '23:00').toISOString());
      await db.update(shows).set({ performanceId: first.id }).where(eq(shows.userId, USER));
      await runShowsNightly(la('2001-06-05', '05:59'));
      assert.deepEqual(await states(), KEPT);

      const moved = await recordPerformance(db, { ...base, localDate: '2001-06-20' });
      assert.deepEqual([moved.id, moved.revision], [first.id, 2]);
      await runShowsNightly(la('2001-06-10', '12:00'));
      assert.deepEqual(await states(), KEPT);

      const off = await recordPerformance(db, { ...base, localDate: '2001-06-20', status: 'postponed' });
      assert.equal(off.revision, 3);
      await runShowsNightly(la('2001-08-01', '12:00'));
      assert.deepEqual(await states(), KEPT);

      // Heard again with nothing new: same revision.
      assert.equal(
        (await recordPerformance(db, { ...base, localDate: '2001-06-20', status: 'postponed' })).revision,
        3,
      );
      await recordPerformance(db, { ...base, localDate: '2001-06-20' });
      await runShowsNightly(la('2001-06-21', '04:00'));
      assert.deepEqual(await states(), { 'ticketed late': 'past' });

      // The show outlives the performance.
      await db.delete(performances).where(eq(performances.id, first.id));
      const [left] = await db.select().from(shows).where(eq(shows.userId, USER));
      assert.equal(left.performanceId, null);
    });

    it('ends a show cancelled only in its listing as cancelled, unless its owner took that back', async () => {
      await seed({ timeZone: LA }, ['late', 'kept', 'on']);
      const listed = { source: 'test', venueId: VENUE, localDate: NIGHT, timeZone: LA };
      const off = await recordPerformance(db, { ...listed, sourceId: `${PREFIX}-off`, status: 'cancelled' });
      const rows = await db.select().from(shows).where(and(eq(shows.userId, USER), eq(shows.state, 'ticketed')));
      const named = (slug: string) => rows.find((s) => s.productionName === `ticketed ${slug}`)!.id;
      await db.update(shows).set({ performanceId: off.id }).where(inArray(shows.id, [named('late'), named('kept')]));
      await db.insert(showSchedules).values({ showId: named('kept'), forDate: NIGHT, status: 'cancelled' });
      await runShowsNightly(la('2001-06-10', '12:00'));
      const after = await db.select().from(shows).where(inArray(shows.id, rows.map((s) => s.id)));
      assert.deepEqual(Object.fromEntries(after.map((s) => [s.id, [s.state, s.ticketStatus]])), {
        [named('late')]: ['past', 'cancelled'],
        [named('kept')]: ['past', null],
        [named('on')]: ['past', null],
      });
    });

    it('keeps a matinee and that evening apart', async () => {
      await seed({ timeZone: LA }, ['late']);
      const play = { source: 'test', venueId: VENUE, localDate: NIGHT, timeZone: LA };
      const matinee = await recordPerformance(db, { ...play, sourceId: `${PREFIX}-2pm`, localTime: '14:00' });
      const evening = await recordPerformance(db, { ...play, sourceId: `${PREFIX}-8pm`, localTime: '20:00' });
      const unknown = await recordPerformance(db, { ...play, sourceId: `${PREFIX}-tba` });
      assert.notEqual(matinee.id, evening.id);
      assert.equal(Number(evening.startsAt) - Number(matinee.startsAt), 6 * 3_600_000);
      assert.deepEqual([unknown.localTime, unknown.startsAt], [null, null]);
    });
  });
});
