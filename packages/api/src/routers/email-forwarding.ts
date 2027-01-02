import { z } from 'zod';
import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { child } from '@showbook/observability';
import { EMAIL_IMPORT_BATCH_SIZE, InputMaxLength } from '@showbook/shared';
import {
  emailForwardingAddresses,
  emailImports,
  type EmailImportTicket,
  type EmailUpdate,
} from '@showbook/db';
import { router, protectedProcedure } from '../trpc';
import { enforceRateLimit } from '../rate-limit';
import {
  forwardingAddress,
  generateForwardingToken,
  inboundEmailConfig,
  inboundEmailsPerDay,
} from '../inbound-email/config';
import { applyEdits, matchOrAsk, reviewTicket, ticketEditsSchema } from '../import-review';
import { isIsoDate, unreadEmail } from '../inbound-email/process';
import { dropNews, newsOfShow, revealCode, reviewNews, saveNews, saveNewsInput, shown } from '../show-news';
import { addToSavedShow, savedShows, ticketValues } from '../saved-show-tickets';
import { cleanTime, ticketStatus, type SavedShow } from '../ticket-match';
import { showsRouter } from './shows';

const log = child({ component: 'api.email_forwarding' });

/** Gmail's confirmation codes stop working after a while; stop showing them. */
const CONFIRMATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** One that couldn't be read is shown for as long. By then the person added the show by hand, or not. */
const UNREAD_TTL_MS = CONFIRMATION_TTL_MS;
const MAX_IDS = EMAIL_IMPORT_BATCH_SIZE;

/** A saved show, or a show of its own. */
const choiceSchema = z.union([z.string().uuid(), z.literal('new')]);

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

const matchable = (ticket: EmailImportTicket): EmailImportTicket =>
  isIsoDate(ticket.date) ? ticket : { ...ticket, date: null };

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
    ...ticketValues(ticket),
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

  /** Badge count: tickets and news waiting, plus one for an unanswered Gmail confirmation.
   * Emails that couldn't be read are counted apart, because app versions from before them can't show one. */
  pendingCount: protectedProcedure.query(async ({ ctx }) => {
    const [row] = await ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(emailImports)
      .where(
        and(
          eq(emailImports.userId, ctx.session.user.id),
          or(
            inArray(emailImports.status, ['pending', 'update']),
            and(
              eq(emailImports.status, 'confirmation'),
              gte(emailImports.receivedAt, new Date(Date.now() - CONFIRMATION_TTL_MS)),
            ),
          ),
        ),
      );
    const [unread] = await ctx.db
      .select({ count: sql<number>`count(*)::int` })
      .from(emailImports)
      .where(
        and(
          eq(emailImports.userId, ctx.session.user.id),
          unreadEmail(),
          gte(emailImports.receivedAt, new Date(Date.now() - UNREAD_TTL_MS)),
        ),
      );
    return { count: row?.count ?? 0, unread: unread?.count ?? 0 };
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
        update: emailImports.update,
        confirmation: emailImports.confirmation,
        receivedAt: emailImports.receivedAt,
      })
      .from(emailImports)
      .where(
        and(
          eq(emailImports.userId, userId),
          or(inArray(emailImports.status, ['pending', 'update', 'confirmation']), unreadEmail()),
        ),
      )
      .orderBy(desc(emailImports.receivedAt));

    const ticketRows = rows.filter(
      (r): r is typeof r & { ticket: EmailImportTicket } => r.status === 'pending' && r.ticket != null,
    );
    const dates = [...new Set(ticketRows.map((r) => r.ticket.date).filter(isIsoDate))];
    const saved = await savedShows(ctx.db, userId, dates);
    const matches = await Promise.all(ticketRows.map((r) => matchOrAsk(ctx.db, matchable(r.ticket), saved)));

    const cutoff = Date.now() - CONFIRMATION_TTL_MS;
    const confirmationRow = rows.find(
      (r) => r.status === 'confirmation' && r.confirmation && r.receivedAt.getTime() >= cutoff,
    );

    return {
      tickets: ticketRows.map((r, i) => {
        const { match, duplicate, unsure } = ticketStatus(matchable(r.ticket), ticketValues(r.ticket), saved, matches[i]);
        const option = ({ id, state, date, time, venueName }: SavedShow) => ({ id, state, date, time, venueName });
        return {
          id: r.id,
          receivedAt: r.receivedAt,
          /** Adding it changes nothing, or it may be a show already saved for that day. */
          duplicate,
          unsure,
          /** The saved show this ticket goes on. */
          match: match.kind === 'match' ? option(match.show) : null,
          /** Saved shows it could be for. The person has to say (`choices`). */
          possible: match.kind === 'ask' ? match.shows.map(option) : [],
          ...r.ticket,
        };
      }),
      /** News about a show, not a ticket. Reviewed one at a time (`news`). */
      updates: rows
        .filter((r): r is typeof r & { update: EmailUpdate } => r.status === 'update' && r.update != null)
        .map((r) => ({ id: r.id, receivedAt: r.receivedAt, ...shown(r.update) })),
      /** Arrived, and couldn't be read yet (`unread`). */
      unread: rows
        .filter((r) => r.status === 'failed' && r.receivedAt.getTime() >= Date.now() - UNREAD_TTL_MS)
        .map(({ id, receivedAt }) => ({ id, receivedAt })),
      confirmation: confirmationRow?.confirmation
        ? {
            id: confirmationRow.id,
            receivedAt: confirmationRow.receivedAt,
            ...confirmationRow.confirmation,
          }
        : null,
    };
  }),

  /** An email that couldn't be read, and what came of it since. */
  unread: protectedProcedure.input(z.object({ id: z.string().uuid() })).query(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const [row] = await ctx.db
      .select({ status: emailImports.status, resolvedAt: emailImports.resolvedAt, receivedAt: emailImports.receivedAt })
      .from(emailImports)
      .where(and(eq(emailImports.id, input.id), eq(emailImports.userId, userId)));
    if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'That message is not here any more.' });
    const config = inboundEmailConfig();
    const [address] = await ctx.db
      .select({ token: emailForwardingAddresses.token })
      .from(emailForwardingAddresses)
      .where(eq(emailForwardingAddresses.userId, userId));
    const waiting = row.status === 'failed' && !row.resolvedAt;
    const state: 'waiting' | 'ticket' | 'news' | 'nothing' | 'closed' =
      waiting ? 'waiting' : row.status === 'pending' ? 'ticket' : row.status === 'update' ? 'news' : row.status === 'not_ticket' ? 'nothing' : 'closed';
    return { state, receivedAt: row.receivedAt, address: config && address ? forwardingAddress(address.token, config) : null };
  }),

  /** One ticket, and what adding it would do. `edits` are the person's, not saved until it is added. */
  review: protectedProcedure
    .input(z.object({ id: z.string().uuid(), edits: ticketEditsSchema.optional(), choice: choiceSchema.optional() }))
    .query(({ ctx, input }) => reviewTicket(ctx.db, ctx.session.user.id, input.id, input.edits, input.choice)),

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
        /** What the person changed in the review, by import id. */
        edits: z.record(z.string().uuid(), ticketEditsSchema).optional(),
        /** The saved show a ticket is for, or `new`, by import id. */
        choices: z.record(z.string().uuid(), choiceSchema).optional(),
        /** `seen` of the review the person is saving, by import id. Anything else by now is refused as `changed`. */
        reviewed: z.record(z.string().uuid(), z.string().max(64)).optional(),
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
      let changed = 0;
      let claimedElsewhere = 0;
      let matched = 0;
      const showIds: Record<string, string> = {};
      for (const row of rows) {
        if (!row.ticket) continue;
        // No date in the email and none typed: it stays in the review list.
        // Guessing one would file the show on the wrong day.
        const edits = input.edits?.[row.id];
        const typed = input.dates?.[row.id] ?? null;
        const date = edits?.date ?? (isIsoDate(row.ticket.date) ? row.ticket.date : typed);
        if (!date || !isIsoDate(date)) {
          failed += 1;
          continue;
        }
        let choice = input.choices?.[row.id];
        const seen = input.reviewed?.[row.id];
        if (seen !== undefined) {
          const now = await reviewTicket(ctx.db, userId, row.id, edits, choice);
          if (!now.open) {
            claimedElsewhere += 1;
            continue;
          }
          if (now.seen !== seen || ['date', 'time', 'which'].includes(now.step)) {
            changed += 1;
            continue;
          }
          // Exactly the show that was on the screen, or exactly none.
          choice = now.shows[0]?.id ?? 'new';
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
          // The row can have gained details from a second email since it was read.
          const ticket = edits ? applyEdits(claimed.ticket, edits) : claimed.ticket;
          const showInput = { ...ticketToShowInput(ticket, row.id, date), clientToday: input.clientToday };
          // Read again for each ticket: the one before may have made the show.
          const match = await matchOrAsk(ctx.db, { ...ticket, date }, await savedShows(ctx.db, userId, [date]));
          const fits = match.kind === 'match' ? [match.show] : match.kind === 'ask' ? match.shows : [];
          const target = choice ? fits.find((s) => s.id === choice) : match.kind === 'match' ? match.show : undefined;
          if (choice && choice !== 'new' && !target) {
            throw new TRPCError({ code: 'NOT_FOUND', message: 'That show does not fit this ticket any more.' });
          }
          let showId = target && (await addToSavedShow(ctx.db, userId, target, showInput)) ? target.id : null;
          // Deleted this moment. A new show is not what was asked for.
          if (!showId && choice && choice !== 'new') {
            throw new TRPCError({ code: 'NOT_FOUND', message: 'That show is not here any more.' });
          }
          if (showId) matched += 1;
          else showId = (await createShow(showInput))?.id ?? null;
          await ctx.db
            .update(emailImports)
            .set({ showId, ticket: null })
            .where(eq(emailImports.id, row.id));
          imported += 1;
          if (showId) showIds[row.id] = showId;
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
        { event: 'email_forwarding.imported', userId, imported, matched, failed, missing, changed },
        'Forwarded tickets imported',
      );
      return { imported, failed, missing, changed, showIds };
    }),

  /** One presale, venue message or change of plans, and the saved show it is about. */
  news: protectedProcedure
    .input(z.object({ id: z.string().uuid(), showId: z.string().uuid().optional() }))
    .query(({ ctx, input }) => reviewNews(ctx.db, ctx.session.user.id, input.id, input.showId)),

  saveNews: protectedProcedure.input(saveNewsInput).mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    await saveNews(ctx.db, userId, input);
    log.info({ event: 'email_forwarding.news_saved', userId, showId: input.showId }, 'News saved on a show');
    return { saved: true } as const;
  }),

  /** Skips it, or takes it off the show. Either way what it said is deleted. */
  dropNews: protectedProcedure.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    return { dropped: await dropNews(ctx.db, ctx.session.user.id, input.id) };
  }),

  /** A mutation, so that no client keeps the code in a cache or a URL. */
  revealCode: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => ({ code: await revealCode(ctx.db, ctx.session.user.id, input.id) })),

  /** What is kept on one saved show. */
  newsOfShow: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(({ ctx, input }) => newsOfShow(ctx.db, ctx.session.user.id, input.showId)),

  /** Discard pending tickets, and emails that couldn't be read. The stored extraction is cleared. */
  dismiss: protectedProcedure.input(idsInput).mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const updated = await ctx.db
      .update(emailImports)
      .set({ status: 'dismissed', ticket: null, resolvedAt: new Date() })
      .where(
        and(
          eq(emailImports.userId, userId),
          or(eq(emailImports.status, 'pending'), unreadEmail()),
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
