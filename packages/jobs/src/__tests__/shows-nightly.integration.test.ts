/**
 * Integration test for runShowsNightly's two date rules: ticketed shows become
 * past, and watched shows are deleted, only once their LAST day is behind us.
 *
 * Run with:
 *   pnpm --filter @showbook/jobs test:integration
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { db, users, shows, venues, sql } from '@showbook/db';
import { eq, like } from 'drizzle-orm';
import { runShowsNightly } from '../shows-nightly';

const PREFIX = 'eea00a11';
const USER = `${PREFIX}-1111-4111-8111-111111111111`;
const VENUE = `${PREFIX}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;

async function cleanup(): Promise<void> {
  const p = `${PREFIX}%`;
  await db.delete(shows).where(eq(shows.userId, USER));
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
      await tx.insert(venues).values({ id: VENUE, name: 'Park', city: 'NYC', country: 'US' });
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

    await runShowsNightly();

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
});
