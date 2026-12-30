import { z } from 'zod';
import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child } from '@showbook/observability';
import { EMAIL_IMPORT_BATCH_SIZE, InputMaxLength } from '@showbook/shared';
import {
  emailForwardingAddresses,
  emailImports,
  performers,
  showPerformers,
  shows,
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

/** `lower(headliner)|YYYY-MM-DD`, the key both import flows dedup on. */
function showKey(headliner: string, date: string): string {
  return `${headliner.toLowerCase().trim()}|${date.slice(0, 10)}`;
}

/**
 * Keys for every show the user already has on the given dates: one per
 * headliner, plus one for the production name (theatre and festivals keep
 * their title there, not in show_performers).
 */
async function existingShowKeys(
  ctx: Context,
  userId: string,
  dates: string[],
): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const rows = await ctx.db
    .select({
      date: shows.date,
      productionName: shows.productionName,
      headliner: performers.name,
    })
    .from(shows)
    .leftJoin(
      showPerformers,
      and(eq(showPerformers.showId, shows.id), eq(showPerformers.role, 'headliner')),
    )
    .leftJoin(performers, eq(performers.id, showPerformers.performerId))
    .where(and(eq(shows.userId, userId), inArray(shows.date, dates)));

  const keys = new Set<string>();
  for (const row of rows) {
    if (!row.date) continue;
    if (row.headliner) keys.add(showKey(row.headliner, row.date));
    if (row.productionName) keys.add(showKey(row.productionName, row.date));
  }
  return keys;
}

function isAlreadyAdded(ticket: EmailImportTicket, keys: Set<string>): boolean {
  if (!isIsoDate(ticket.date)) return false;
  if (keys.has(showKey(ticket.headliner, ticket.date))) return true;
  return ticket.production_name
    ? keys.has(showKey(ticket.production_name, ticket.date))
    : false;
}

/** `price_paid` is a decimal column: "$1,095.00" becomes "1095.00", prose becomes nothing. */
function decimalPrice(price: string | null): string | undefined {
  const cleaned = price?.replace(/[$,\s]/g, '') ?? '';
  return /^\d{1,7}(?:\.\d{1,2})?$/.test(cleaned) ? cleaned : undefined;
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
    sourceRefs: { email: true, emailImportId: importId, importedAt: new Date().toISOString() },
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
    const keys = await existingShowKeys(ctx, userId, dates);

    const cutoff = Date.now() - CONFIRMATION_TTL_MS;
    const confirmationRow = rows.find(
      (r) => r.status === 'confirmation' && r.confirmation && r.receivedAt.getTime() >= cutoff,
    );

    return {
      tickets: ticketRows.map((r) => ({
        id: r.id,
        receivedAt: r.receivedAt,
        duplicate: isAlreadyAdded(r.ticket, keys),
        ...r.ticket,
      })),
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
   * Add the chosen pending tickets as shows. Runs `shows.create` for each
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
          const show = await createShow({
            ...ticketToShowInput(claimed.ticket, row.id, date),
            clientToday: input.clientToday,
          });
          await ctx.db
            .update(emailImports)
            .set({ showId: show?.id ?? null, ticket: null })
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
        { event: 'email_forwarding.imported', userId, imported, failed, missing },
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
