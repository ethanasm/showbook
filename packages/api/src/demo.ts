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
 * - The shows are made up, but the artists and venues are real rows in the
 *   shared catalog, so photos, maps and predicted setlists work as they do
 *   for everyone. Dates are relative to today and refreshed on entry.
 */

import { TRPCError } from '@trpc/server';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import {
  db as defaultDb,
  performers,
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
  singleMainSet,
  type PerformerSetlistsMap,
} from '@showbook/shared';
import { child } from '@showbook/observability';
import {
  DEMO_FOLLOWED_ARTISTS,
  DEMO_FOLLOWED_VENUES,
  DEMO_REGION,
  DEMO_SHOWS,
  DEMO_VENUES,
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

function isoDate(now: Date, offsetDays: number): string {
  const d = new Date(now);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** The shared row for each name, created bare when the catalog lacks it. */
async function resolvePerformers(tx: Tx, names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const found = await tx
    .select({ id: performers.id, name: performers.name })
    .from(performers)
    .where(inArray(sql`lower(${performers.name})`, names.map((n) => n.toLowerCase())))
    // Same-named rows exist; prefer one Ticketmaster knows.
    .orderBy(sql`${performers.ticketmasterAttractionId} IS NULL`, performers.id);
  for (const row of found) {
    const key = row.name.toLowerCase();
    if (!out.has(key)) out.set(key, row.id);
  }
  const missing = names.filter((n) => !out.has(n.toLowerCase()));
  if (missing.length > 0) {
    const created = await tx
      .insert(performers)
      .values(missing.map((name) => ({ name })))
      .returning({ id: performers.id, name: performers.name });
    for (const row of created) out.set(row.name.toLowerCase(), row.id);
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
 * Create or refresh the demo account. Show ids are fixed, so moving the
 * dates forward never breaks a page another visitor has open. Runs at most
 * once per UTC day; `force` skips that check.
 */
export async function ensureDemoUser(
  args: { db?: Database; now?: Date; force?: boolean } = {},
): Promise<DemoUser> {
  const db = args.db ?? defaultDb;
  const now = args.now ?? new Date();

  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('showbook.demo'))`);

    const today = isoDate(now, 0);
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
          and(eq(shows.userId, DEMO_USER_ID), sql`${shows.sourceRefs}->>'demoDay' = ${today}`),
        );
      if (fresh?.n === DEMO_SHOWS.length) return;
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

    const performerIds = await resolvePerformers(tx, [
      ...new Set([
        ...DEMO_SHOWS.flatMap((s) => [...(s.headliner ? [s.headliner] : []), ...(s.support ?? [])]),
        ...DEMO_FOLLOWED_ARTISTS,
      ]),
    ]);
    const performerId = (name: string) => performerIds.get(name.toLowerCase())!;
    const venueIds = await resolveVenues(tx);

    for (const show of DEMO_SHOWS) {
      const setlists: PerformerSetlistsMap | null =
        show.setlist && show.headliner
          ? { [performerId(show.headliner)]: singleMainSet(show.setlist) }
          : null;
      const row = {
        userId: DEMO_USER_ID,
        kind: show.kind,
        state: show.state,
        venueId: venueIds.get(show.venue)!,
        date: isoDate(now, show.day),
        endDate: show.endDay === undefined ? null : isoDate(now, show.endDay),
        seat: show.seat ?? null,
        pricePaid: show.pricePaid ?? null,
        ticketCount: show.ticketCount ?? 1,
        tourName: show.tourName ?? null,
        productionName: show.productionName ?? null,
        notes: show.notes ?? null,
        setlists,
        // A real-looking but invented date must never link to a ticket page.
        ticketUrl: null,
        sourceRefs: { demoDay: today },
        updatedAt: now,
      };
      await tx
        .insert(shows)
        .values({ id: show.id, ...row })
        .onConflictDoUpdate({ target: shows.id, set: row });
      const cast = [
        ...(show.headliner ? [{ name: show.headliner, role: 'headliner' as const }] : []),
        ...(show.support ?? []).map((name) => ({ name, role: 'support' as const })),
      ];
      if (cast.length > 0) {
        await tx
          .insert(showPerformers)
          .values(
            cast.map((c, i) => ({
              showId: show.id,
              performerId: performerId(c.name),
              role: c.role,
              sortOrder: i,
            })),
          )
          .onConflictDoNothing();
      }
    }
    await tx.delete(shows).where(
      and(
        eq(shows.userId, DEMO_USER_ID),
        notInArray(
          shows.id,
          DEMO_SHOWS.map((s) => s.id),
        ),
      ),
    );

    await tx
      .insert(userPerformerFollows)
      .values(
        DEMO_FOLLOWED_ARTISTS.map((name) => ({
          userId: DEMO_USER_ID,
          performerId: performerId(name),
        })),
      )
      .onConflictDoNothing();
    await tx
      .insert(userVenueFollows)
      .values(
        DEMO_FOLLOWED_VENUES.map((name) => ({
          userId: DEMO_USER_ID,
          venueId: venueIds.get(name)!,
        })),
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
    log.info({ event: 'demo.refreshed', count: DEMO_SHOWS.length }, 'Demo account refreshed');
  });

  return DEMO_USER;
}
