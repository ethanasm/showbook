/** Which venues are asked about, and what is kept when Ticketmaster doesn't answer. */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { db, eq, shows, users, venues } from '@showbook/db';
import { like } from 'drizzle-orm';
import { TMError, type TMVenue } from '@showbook/api';
import { refreshVenueGuides } from '../venue-guides';

const P = 'ee5da7e9';
const USER = `${P}-1111-4111-8111-111111111111`;
const venueId = (n: number) => `${P}-aaaa-4aaa-8aaa-aaaaaaaaaaa${n}`;
const now = new Date();
const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

async function clear() {
  await db.delete(shows).where(eq(shows.userId, USER));
  await db.delete(venues).where(like(venues.name, 'Guide test %'));
  await db.delete(users).where(eq(users.id, USER));
}

describe('venue guides', () => {
  before(async () => {
    await clear();
    await db.insert(users).values({ id: USER, email: `${P}@guide.test` });
    await db.insert(venues).values(
      [1, 2, 3, 4].map((n) => ({
        id: venueId(n), name: `Guide test ${n}`, city: 'Berkeley', country: 'US', ticketmasterVenueId: n === 4 ? null : `${P}-${n}`,
        ...(n === 2 && { entryGuide: 'Old rules.', guideCheckedAt: new Date(now.getTime() - 3 * 86_400_000) }),
      })),
    );
    await db.insert(shows).values(
      ([[1, 3], [2, 0], [3, 30], [4, 2]] as const).map(([n, offset]) => ({
        userId: USER, kind: 'concert' as const, state: 'ticketed' as const, venueId: venueId(n), date: day(offset),
      })),
    );
  });
  after(clear);

  const mine = async () =>
    (await db.select().from(venues).where(like(venues.name, 'Guide test %')).orderBy(venues.name)).map((v) => [v.entryGuide, v.address, v.guideCheckedAt !== null]);
  const ours = (id: string) => id.startsWith(P);

  it('reads venues with a show this week, and keeps what it had through an outage', async () => {
    const asked: string[] = [];
    const answer: Record<string, () => TMVenue> = {
      [`${P}-1`]: () => ({ id: '1', name: 'x', address: { line1: '2001 Gayley Rd' }, generalInfo: { generalRule: 'No glass.' } }),
      [`${P}-2`]: () => { throw new Error('down'); },
    };
    const fetchVenue = async (id: string) => {
      if (!ours(id)) return null;
      asked.push(id);
      return answer[id]!();
    };
    const first = await refreshVenueGuides(now, fetchVenue);
    assert.deepEqual(asked.sort(), [`${P}-1`, `${P}-2`]);
    assert.ok(first.failed === 1 && first.checked === 1);
    assert.deepEqual(await mine(), [['No glass.', '2001 Gayley Rd', true], ['Old rules.', null, true], [null, null, false], [null, null, false]]);

    // Asked, with or without an answer, so a venue that has none goes to the back.
    const tried = (await db.select().from(venues).where(like(venues.name, 'Guide test %')).orderBy(venues.name)).map((v) => v.guideTriedAt !== null);
    assert.deepEqual(tried, [true, true, false, false]);

    // Only the one that failed is asked again that day.
    asked.length = 0;
    answer[`${P}-2`] = () => ({ id: '2', name: 'x' });
    await refreshVenueGuides(now, fetchVenue);
    assert.deepEqual(asked, [`${P}-2`]);
    assert.deepEqual((await mine())[1], [null, null, true]);
  });

  it('stops at the shared limit, and never throws', async () => {
    let calls = 0;
    const later = new Date(now.getTime() + 86_400_000);
    const result = await refreshVenueGuides(later, async () => {
      calls += 1;
      throw new TMError('slow down', 429);
    });
    assert.equal(calls, 1);
    assert.equal(result.checked, 0);
  });
});
