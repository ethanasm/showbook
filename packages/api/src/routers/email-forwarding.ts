import { z } from 'zod';
import { and, desc, eq, exists, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { TRPCError } from '@trpc/server';
import { child } from '@showbook/observability';
import { cleanImportedPrice, EMAIL_IMPORT_BATCH_SIZE, InputMaxLength } from '@showbook/shared';
import {
  emailForwardingAddresses,
  emailImports,
  performances,
  performers,
  showPerformers,
  shows,
  venues,
  type EmailImportTicket,
} from '@showbook/db';
import { router, protectedProcedure, type Context } from '../trpc';
import { enforceRateLimit } from '../rate-limit';
import {
  forwardingAddress,
  generateForwardingToken,
  inboundEmailConfig,
  inboundEmailsPerDay,
} from '../inbound-email/config';
import { isIsoDate } from '../inbound-email/process';
import { extendPass } from '../show-pass';
import { cleanTime, matchTicket, ticketAdds, type SavedShow } from '../ticket-match';
import { showsRouter } from './shows';

const log = child({ component: 'api.email_forwarding' });

/** Gmail's confirmation codes stop working after a while; stop showing them. */
const CONFIRMATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_IDS = EMAIL_IMPORT_BATCH_SIZE;

const idsInput = z.object({ ids: z.array(z.string().uuid()).min(1).max(MAX_IDS) });

function utcMidnight(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function requireConfig() {
  const config = inboundEmailConfig();
  if (!config) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Email forwarding is not set up on this server.',
    });
  }
  return config;
}

/** The user's shows that a ticket for one of these days could be for. */
async function savedShows(ctx: Context, userId: string, dates: string[]): Promise<SavedShow[]> {
  if (dates.length === 0) return [];
  const sorted = [...dates].sort();
  const other = alias(performances, 'other');
  const rows = await ctx.db
    .select({
      id: shows.id,
      state: shows.state,
      productionName: shows.productionName,
      headliner: performers.name,
      venueName: venues.name,
      venueCity: venues.city,
      date: shows.date,
      endDate: shows.endDate,
      performanceTime: performances.localTime,
      twoThatDay: exists(
        ctx.db
          .select({ id: other.id })
          .from(other)
          .where(
            and(
              eq(other.announcementId, performances.announcementId),
              eq(other.localDate, performances.localDate),
              ne(other.id, performances.id),
            ),
          ),
      ).mapWith(Boolean),
      sourceRefs: shows.sourceRefs,
      seat: shows.seat,
      pricePaid: shows.pricePaid,
      ticketCount: shows.ticketCount,
    })
    .from(shows)
    .innerJoin(venues, eq(venues.id, shows.venueId))
    .leftJoin(performances, eq(performances.id, shows.performanceId))
    .leftJoin(
      showPerformers,
      and(eq(showPerformers.showId, shows.id), eq(showPerformers.role, 'headliner')),
    )
    .leftJoin(performers, eq(performers.id, showPerformers.performerId))
    .where(
      and(
        eq(shows.userId, userId),
        or(
          inArray(shows.date, dates),
          and(lte(shows.date, sorted.at(-1)!), gte(shows.endDate, sorted[0]!)),
          and(isNull(shows.date), eq(shows.state, 'watching')),
        ),
      ),
    );

  const byId = new Map<string, SavedShow>();
  for (const { headliner, productionName, performanceTime, sourceRefs, ...row } of rows) {
    const show: SavedShow = byId.get(row.id) ?? {
      ...row,
      time: cleanTime(performanceTime ?? (sourceRefs as { startTime?: string } | null)?.startTime),
      titles: productionName ? [productionName] : [],
    };
    if (headliner) show.titles.push(headliner);
    byId.set(row.id, show);
  }
  return [...byId.values()];
}

const matchable = (ticket: EmailImportTicket): EmailImportTicket =>
  isIsoDate(ticket.date) ? ticket : { ...ticket, date: null };

/**
 * Put a ticket on a show that is already saved. A watched show becomes
 * ticketed and keeps its id, notes and photos; a show that isn't watched any
 * more never goes back. Gaps are filled in the UPDATE itself, so a value the
 * person typed meanwhile wins.
 */
async function addToSavedShow(
  ctx: Context,
  userId: string,
  show: SavedShow,
  input: ReturnType<typeof ticketToShowInput>,
): Promise<boolean> {
  const adds = ticketAdds(show, input);
  const [updated] = await ctx.db
    .update(shows)
    .set({
      state: sql`CASE WHEN ${shows.state} = 'watching' THEN 'ticketed'::state ELSE ${shows.state} END`,
      date: sql`coalesce(${shows.date}, ${input.date}::date)`,
      seat: sql`coalesce(nullif(${shows.seat}, ''), ${adds.seat ?? null})`,
      pricePaid: sql`coalesce(${shows.pricePaid}, ${adds.pricePaid ?? null}::numeric)`,
      ...(adds.ticketCount && {
        ticketCount: sql`CASE WHEN ${shows.ticketCount} = 1 THEN ${adds.ticketCount}::int ELSE ${shows.ticketCount} END`,
      }),
      // What the show came from first stays: the Wallet import reads it.
      sourceRefs: sql`${JSON.stringify(input.sourceRefs)}::jsonb || coalesce(${shows.sourceRefs}, '{}'::jsonb)`,
      updatedAt: new Date(),
    })
    .where(and(eq(shows.id, show.id), eq(shows.userId, userId)))
    .returning({ id: shows.id });
  if (!updated) return false;
  await extendPass(ctx.db, userId, show.id);
  return true;
}

/** `price_paid` is a decimal column: "$1,095.00" becomes "1095.00", prose becomes nothing. */
function decimalPrice(price: string | null): string | undefined {
  return cleanImportedPrice(price) || undefined;
}

/**
 * The same mapping the Gmail and setlist.fm review flows send to
 * `shows.create`. Model output is clamped to the create schema's limits so
 * an over-long seat string cannot fail the whole import.
 */
export function ticketToShowInput(ticket: EmailImportTicket, importId: string, date: string) {
  return {
    kind: ticket.kind_hint ?? ('concert' as const),
    headliner: { name: ticket.headliner.slice(0, InputMaxLength.performerName) },
    venue: {
      name: (ticket.venue_name ?? 'Unknown Venue').slice(0, InputMaxLength.venueName),
      city: (ticket.venue_city ?? 'Unknown').slice(0, InputMaxLength.venueCity),
      stateRegion: ticket.venue_state?.slice(0, InputMaxLength.venueRegion) ?? undefined,
    },
    date,
    // A forwarded ticket is a ticket, with or without a seat or a price. Left
    // out, it would be filed as watching, which the nightly job deletes once
    // the date has passed.
    hasTickets: true,
    seat: ticket.seat?.slice(0, InputMaxLength.seat) ?? undefined,
    pricePaid: decimalPrice(ticket.price),
    ticketCount:
      Number.isInteger(ticket.ticket_count) && (ticket.ticket_count ?? 0) > 0
        ? (ticket.ticket_count as number)
        : 1,
    productionName: ticket.production_name?.slice(0, InputMaxLength.productionName) ?? undefined,
    // Persisted so a show can be traced back to the forwarded message that
    // produced it, the way Gmail imports keep `gmailMessageId`.
    // The start time is what tells two showings on one day apart.
    sourceRefs: {
      email: true,
      emailImportId: importId,
      importedAt: new Date().toISOString(),
      ...(cleanTime(ticket.time) && { startTime: cleanTime(ticket.time) }),
    },
  };
}

/**
 * Ticket import by email forwarding: the user's private address and the
 * list of forwarded tickets waiting for review.
 *
 * Turning forwarding on (`enable`) is the consent step: the settings card
 * says forwarded mail is read by Groq before the button, and no address
 * exists until it is pressed. Mail to a rotated or disabled address is
 * dropped by the inbound endpoint.
 */
export const emailForwardingRouter = router({
  status: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const config = inboundEmailConfig();
    const dailyCap = inboundEmailsPerDay();
    if (!config) {
      return {
        configured: false as const,
        address: null,
        dailyCap,
        receivedToday: 0,
        lastReceivedAt: null,
        lastStatus: null,
      };
    }

    const [address] = await ctx.db
      .select({ token: emailForwardingAddresses.token })
      .from(emailForwardingAddresses)
      .where(eq(emailForwardingAddresses.userId, userId))
      .limit(1);

    const [today] = await ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(emailImports)
      .where(
        and(eq(emailImports.userId, userId), gte(emailImports.receivedAt, utcMidnight(new Date()))),
      );
    const [last] = await ctx.db
      .select({ receivedAt: emailImports.receivedAt, status: emailImports.status })
      .from(emailImports)
      .where(eq(emailImports.userId, userId))
      .orderBy(desc(emailImports.receivedAt))
      .limit(1);

    return {
      configured: true as const,
      address: address ? forwardingAddress(address.token, config) : null,
      dailyCap,
      receivedToday: today?.count ?? 0,
      lastReceivedAt: last?.receivedAt ?? null,
      lastStatus: last?.status ?? null,
    };
  }),

  /** Badge count: tickets waiting, plus one for an unanswered Gmail confirmation. */
  pendingCount: protectedProcedure.query(async ({ ctx }) => {
    const [row] = await ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(emailImports)
      .where(
        and(
          eq(emailImports.userId, ctx.session.user.id),
          or(
            eq(emailImports.status, 'pending'),
            and(
              eq(emailImports.status, 'confirmation'),
              gte(emailImports.receivedAt, new Date(Date.now() - CONFIRMATION_TTL_MS)),
            ),
          ),
        ),
      );
    return { count: row?.count ?? 0 };
  }),

  enable: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const config = requireConfig();
    await ctx.db
      .insert(emailForwardingAddresses)
      .values({ userId, token: generateForwardingToken() })
      .onConflictDoNothing({ target: emailForwardingAddresses.userId });
    const [row] = await ctx.db
      .select({ token: emailForwardingAddresses.token })
      .from(emailForwardingAddresses)
      .where(eq(emailForwardingAddresses.userId, userId))
      .limit(1);
    if (!row) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Could not create the address' });
    log.info({ event: 'email_forwarding.enabled', userId }, 'Email forwarding enabled');
    return { address: forwardingAddress(row.token, config) };
  }),

  /** Replace the address. The old one stops working at once. */
  rotate: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const config = requireConfig();
    enforceRateLimit(`email-forwarding.rotate:${userId}`, { max: 10, windowMs: 60 * 60 * 1000 });
    const [row] = await ctx.db
      .update(emailForwardingAddresses)
      .set({ token: generateForwardingToken(), rotatedAt: new Date() })
      .where(eq(emailForwardingAddresses.userId, userId))
      .returning({ token: emailForwardingAddresses.token });
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'Email forwarding is not turned on' });
    log.info({ event: 'email_forwarding.rotated', userId }, 'Forwarding address rotated');
    return { address: forwardingAddress(row.token, config) };
  }),

  /** Turn forwarding off. Tickets already waiting stay reviewable. */
  disable: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    await ctx.db
      .delete(emailForwardingAddresses)
      .where(eq(emailForwardingAddresses.userId, userId));
    log.info({ event: 'email_forwarding.disabled', userId }, 'Email forwarding disabled');
    return { disabled: true } as const;
  }),

  pending: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const rows = await ctx.db
      .select({
        id: emailImports.id,
        status: emailImports.status,
        ticket: emailImports.ticket,
        confirmation: emailImports.confirmation,
        receivedAt: emailImports.receivedAt,
      })
      .from(emailImports)
      .where(
        and(
          eq(emailImports.userId, userId),
          inArray(emailImports.status, ['pending', 'confirmation']),
        ),
      )
      .orderBy(desc(emailImports.receivedAt));

    const ticketRows = rows.filter(
      (r): r is typeof r & { ticket: EmailImportTicket } => r.status === 'pending' && r.ticket != null,
    );
    const dates = [...new Set(ticketRows.map((r) => r.ticket.date).filter(isIsoDate))];
    const saved = await savedShows(ctx, userId, dates);

    const cutoff = Date.now() - CONFIRMATION_TTL_MS;
    const confirmationRow = rows.find(
      (r) => r.status === 'confirmation' && r.confirmation && r.receivedAt.getTime() >= cutoff,
    );

    return {
      tickets: ticketRows.map((r) => {
        const match = matchTicket(matchable(r.ticket), saved);
        const option = ({ id, state, date, time, venueName }: SavedShow) => ({ id, state, date, time, venueName });
        return {
          id: r.id,
          receivedAt: r.receivedAt,
          /** Adding it changes nothing, or it may be a show already saved for that day. */
          duplicate:
            match.kind === 'match'
              ? Object.keys(ticketAdds(match.show, ticketToShowInput(r.ticket, r.id, r.ticket.date!))).length === 0
              : match.kind === 'ask' && match.shows.some((s) => s.date !== null),
          /** The saved show this ticket goes on. */
          match: match.kind === 'match' ? option(match.show) : null,
          /** Saved shows it could be for. The person has to say (`choices`). */
          possible: match.kind === 'ask' ? match.shows.map(option) : [],
          ...r.ticket,
        };
      }),
      confirmation: confirmationRow?.confirmation
        ? {
            id: confirmationRow.id,
            receivedAt: confirmationRow.receivedAt,
            ...confirmationRow.confirmation,
          }
        : null,
    };
  }),

  /**
   * Add the chosen pending tickets. One that fits a saved show goes on that
   * show, so a watched show becomes ticketed in place. Anything that could be
   * for more than one is a show of its own unless `choices` says which.
   * Otherwise runs `shows.create` for each
   * (venue matching, enrichment and all, exactly what the Gmail review flow
   * triggers from the client), then marks the row imported and drops the
   * stored ticket: the show now holds that data.
   */
  importTickets: protectedProcedure
    .input(
      idsInput.extend({
        /** The client's local calendar day, passed through to `shows.create`. */
        clientToday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        /** Dates the user typed for tickets whose email had none, by import id. */
        dates: z.record(z.string().uuid(), z.string().max(10)).optional(),
        /** The saved show a ticket is for, or `new`, by import id. */
        choices: z.record(z.string().uuid(), z.union([z.string().uuid(), z.literal('new')])).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const rows = await ctx.db
        .select({ id: emailImports.id, ticket: emailImports.ticket })
        .from(emailImports)
        .where(
          and(
            eq(emailImports.userId, userId),
            eq(emailImports.status, 'pending'),
            inArray(emailImports.id, input.ids),
          ),
        );

      const createShow = showsRouter.createCaller(ctx).create;
      let imported = 0;
      let failed = 0;
      let claimedElsewhere = 0;
      let matched = 0;
      for (const row of rows) {
        if (!row.ticket) continue;
        // No date in the email and none typed: it stays in the review list.
        // Guessing one would file the show on the wrong day.
        const typed = input.dates?.[row.id] ?? null;
        const date = isIsoDate(row.ticket.date) ? row.ticket.date : typed;
        if (!date || !isIsoDate(date)) {
          failed += 1;
          continue;
        }
        // Claim the row before creating its show. A double tap, or the web
        // and the phone at once, both read it as pending above; only one
        // UPDATE finds it still pending, so only one show is created.
        const [claimed] = await ctx.db
          .update(emailImports)
          .set({ status: 'imported', resolvedAt: new Date() })
          .where(
            and(
              eq(emailImports.id, row.id),
              eq(emailImports.userId, userId),
              eq(emailImports.status, 'pending'),
            ),
          )
          .returning({ id: emailImports.id, ticket: emailImports.ticket });
        if (!claimed?.ticket) {
          claimedElsewhere += 1;
          continue;
        }
        try {
          const showInput = ticketToShowInput(claimed.ticket, row.id, date);
          // Read again for each ticket: the one before may have made the show.
          const match = matchTicket({ ...claimed.ticket, date }, await savedShows(ctx, userId, [date]));
          const fits = match.kind === 'match' ? [match.show] : match.kind === 'ask' ? match.shows : [];
          const choice = input.choices?.[row.id];
          const target = choice ? fits.find((s) => s.id === choice) : match.kind === 'match' ? match.show : undefined;
          if (choice && choice !== 'new' && !target) {
            throw new TRPCError({ code: 'NOT_FOUND', message: 'That show does not fit this ticket any more.' });
          }
          let showId = target && (await addToSavedShow(ctx, userId, target, showInput)) ? target.id : null;
          if (showId) matched += 1;
          else showId = (await createShow({ ...showInput, clientToday: input.clientToday }))?.id ?? null;
          await ctx.db
            .update(emailImports)
            .set({ showId, ticket: null })
            .where(eq(emailImports.id, row.id));
          imported += 1;
        } catch (err) {
          failed += 1;
          // Hand it back so it is still there to try again or dismiss.
          await ctx.db
            .update(emailImports)
            .set({ status: 'pending', resolvedAt: null })
            .where(and(eq(emailImports.id, row.id), eq(emailImports.status, 'imported')));
          log.warn(
            { err, event: 'email_forwarding.import_failed', userId, importId: row.id },
            'Forwarded ticket could not be added',
          );
        }
      }
      // Ids that were not pending any more (imported from another device).
      const missing = input.ids.length - rows.length + claimedElsewhere;
      log.info(
        { event: 'email_forwarding.imported', userId, imported, matched, failed, missing },
        'Forwarded tickets imported',
      );
      return { imported, failed, missing };
    }),

  /** Discard pending tickets. The stored extraction is cleared. */
  dismiss: protectedProcedure.input(idsInput).mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const updated = await ctx.db
      .update(emailImports)
      .set({ status: 'dismissed', ticket: null, resolvedAt: new Date() })
      .where(
        and(
          eq(emailImports.userId, userId),
          eq(emailImports.status, 'pending'),
          inArray(emailImports.id, input.ids),
        ),
      )
      .returning({ id: emailImports.id });
    log.info(
      { event: 'email_forwarding.dismissed', userId, count: updated.length },
      'Forwarded tickets dismissed',
    );
    return { dismissed: updated.length };
  }),

  /** Hide the Gmail confirmation once the user has dealt with it. */
  dismissConfirmation: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db
        .update(emailImports)
        .set({ status: 'confirmation_done', confirmation: null, resolvedAt: new Date() })
        .where(
          and(
            eq(emailImports.userId, ctx.session.user.id),
            eq(emailImports.status, 'confirmation'),
            eq(emailImports.id, input.id),
          ),
        )
        .returning({ id: emailImports.id });
      return { dismissed: updated.length > 0 };
    }),
});
