import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { db, shows, eq, and } from '@showbook/db';
import { placesOf } from '@showbook/api';
import { buildIcs, placeOf, playsAt, slugifyForFilename } from '@showbook/shared';
import { withRequestLog } from '@/lib/request-log';
import { subscriptionRefusal } from '@/lib/subscription-gate';

async function handleGet(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  const refused = await subscriptionRefusal(session.user.id);
  if (refused) return refused;
  const { id } = await params;

  const show = await db.query.shows.findFirst({
    where: and(eq(shows.id, id), eq(shows.userId, session.user.id)),
    with: {
      venue: true,
      showPerformers: { with: { performer: true } },
    },
  });

  if (!show) return new NextResponse('Not Found', { status: 404 });

  // Watching shows from a multi-night run can have no committed date yet —
  // there's nothing to put on the calendar until the user picks one.
  if (!show.date) {
    return new NextResponse(
      'No calendar export available — pick a date for this show first.',
      { status: 409 },
    );
  }

  const headlinerSP =
    show.showPerformers.find(
      (sp) => sp.role === 'headliner' && sp.sortOrder === 0,
    ) ?? show.showPerformers.find((sp) => sp.role === 'headliner');
  const isTheatreLike = show.kind === 'theatre' || show.kind === 'festival';
  const title =
    (isTheatreLike && show.productionName) ||
    headlinerSP?.performer.name ||
    'Show';

  const place = (await placesOf(db, [show.id])).get(show.id);
  const venueLine = [
    placeOf(show.venue, place).name,
    show.venue.city,
    show.venue.stateRegion ?? show.venue.country,
  ]
    .filter(Boolean)
    .join(', ');

  const supportNames = show.showPerformers
    .filter((sp) => sp.role === 'support')
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((sp) => sp.performer.name);

  const descLines: string[] = [];
  if (show.tourName) descLines.push(`Tour: ${show.tourName}`);
  if (supportNames.length) descLines.push(`With: ${supportNames.join(', ')}`);
  if (show.seat) descLines.push(`Seat: ${show.seat}`);

  const ics = buildIcs([
    {
      uid: `show-${show.id}@showbook`,
      summary: `${title} @ ${playsAt({ ...show, place })}`,
      when: {
        startDate: show.date,
        // Only a festival's end date is days you attend; a theatre run's isn't.
        endDate: show.kind === 'festival' ? show.endDate : null,
      },
      location: venueLine,
      description: descLines.join('\n'),
    },
  ]);

  const filename = `${slugifyForFilename(title)}-${show.date}.ics`;

  return new NextResponse(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
    },
  });
}

export const GET = withRequestLog('GET', '/api/shows/[id]/ical', handleGet);
