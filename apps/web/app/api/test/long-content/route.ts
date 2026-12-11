/**
 * Test-only helper: adds the long-content stress fixtures for the
 * responsive audit to the worker's user:
 *   - a concert whose headliner is over 60 characters with spaces and
 *     ends in a 60-plus character unbroken token (no wrap opportunity)
 *   - a 45-artist festival
 *   - a show at a venue with no city
 * Call after /api/test/seed (which wipes the user's shows).
 */
import { NextRequest, NextResponse } from 'next/server';
import { db, shows, showPerformers, performers, venues, users, eq } from '@showbook/db';
import { testRouteGuard } from '../_guard';
import { workerEmail } from '../_worker';

// 60+ characters with no space or hyphen: only overflow-wrap can break it.
const UNBROKEN_TOKEN = 'Hyperextendedunbrokenbandnamewithnospacesorhyphensanywhereatall';
const LONG_HEADLINER = `The Extraordinarily Long Named Ensemble ${UNBROKEN_TOKEN}`;
const FESTIVAL_NAME = 'Overflow Fest With A Deliberately Long Production Name';

// performers.name has no unique index, so an insert never conflicts: look
// the name up first, or every call would add another 46 rows.
async function performerId(name: string): Promise<string> {
  const existing = await db.query.performers.findFirst({ where: eq(performers.name, name) });
  if (existing) return existing.id;
  const [row] = await db.insert(performers).values({ name }).returning();
  return row!.id;
}

export async function GET(req: NextRequest) {
  const guardResponse = testRouteGuard();
  if (guardResponse) return guardResponse;

  const email = workerEmail(req.nextUrl.searchParams.get('worker'));
  const user = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (!user) return NextResponse.json({ error: 'No test user' }, { status: 404 });

  try {
    const venueName = 'The Venue With No City Recorded';
    let venue = await db.query.venues.findFirst({ where: eq(venues.name, venueName) });
    if (!venue) {
      const [created] = await db
        .insert(venues)
        .values({ name: venueName, city: '', country: 'US' })
        .returning();
      venue = created!;
    }

    const headlinerId = await performerId(LONG_HEADLINER);
    const [concert] = await db
      .insert(shows)
      .values({ userId: user.id, kind: 'concert', state: 'past', venueId: venue.id, date: '2025-03-01' })
      .returning();
    await db.insert(showPerformers).values({
      showId: concert!.id,
      performerId: headlinerId,
      role: 'headliner',
      sortOrder: 0,
    });

    const [festival] = await db
      .insert(shows)
      .values({
        userId: user.id,
        kind: 'festival',
        state: 'past',
        venueId: venue.id,
        date: '2025-06-06',
        endDate: '2025-06-08',
        productionName: FESTIVAL_NAME,
      })
      .returning();
    for (let i = 0; i < 45; i++) {
      const id = await performerId(`Overflow Fest Artist Number ${String(i + 1).padStart(2, '0')}`);
      await db.insert(showPerformers).values({
        showId: festival!.id,
        performerId: id,
        role: i === 0 ? 'headliner' : 'support',
        sortOrder: i,
      });
    }

    return NextResponse.json({ ok: true, concertId: concert!.id, festivalId: festival!.id, venueId: venue.id });
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
