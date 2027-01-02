import { z } from 'zod';
import { and, sql } from 'drizzle-orm';
import { child } from '@showbook/observability';
import { venues, type Database, type EmailImportTicket } from '@showbook/db';
import { InputMaxLength, isRealCalendarDate } from '@showbook/shared';
import { router, protectedProcedure } from '../trpc';
import { applyEdits, listingOf, reviewOf, ticketEditsSchema, type TicketEdits } from '../import-review';
import { choiceSchema, saveTicket, ticketShow } from '../import-ticket';
import { showWithPass } from '../saved-show-tickets';
import { cleanTime } from '../ticket-match';

const log = child({ component: 'api.wallet' });

/** What the phone read from the pass. The file itself never leaves the phone. */
const passSchema = z.object({
  serialNumber: z.string().min(1).max(256),
  passTypeIdentifier: z.string().max(256),
  title: z.string().trim().min(1).max(InputMaxLength.performerName),
  venueName: z.string().trim().min(1).max(InputMaxLength.venueName),
  kind: z.enum(['concert', 'theatre', 'comedy', 'festival']).optional(),
  date: z.string().refine(isRealCalendarDate).optional(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
  seat: z.string().max(InputMaxLength.seat).optional(),
});
type Pass = z.infer<typeof passSchema>;

const reviewInput = z.object({ pass: passSchema, edits: ticketEditsSchema.optional(), choice: choiceSchema.optional() });

/** A pass gives no city, no price and no count. What kind of show it is, is the phone's guess from who issued it. */
async function ticketOf(db: Database, pass: Pass, edits?: TicketEdits): Promise<EmailImportTicket> {
  const ticket = applyEdits(
    {
      headliner: pass.title,
      production_name: null,
      venue_name: pass.venueName,
      venue_city: null,
      venue_state: null,
      date: pass.date ?? null,
      time: pass.time ?? null,
      seat: pass.seat ?? null,
      price: null,
      ticket_count: null,
      kind_hint: null,
      confidence: 'high',
    },
    edits,
  );
  const listing = await listingOf(db, ticket);
  const place = listing.venue ?? (await onlyVenueNamed(db, pass.venueName));
  return {
    ...ticket,
    kind_hint: listing.kind ?? pass.kind ?? 'concert',
    ...(place && { venue_name: place.name, venue_city: place.city, venue_state: place.stateRegion }),
  };
}

/** A venue by that name, when it is the only one we know. Without its city a new show would get a venue of its own. */
async function onlyVenueNamed(db: Database, name: string) {
  const found = await db
    .select({ name: venues.name, city: venues.city, stateRegion: venues.stateRegion })
    .from(venues)
    .where(and(sql`lower(${venues.name}) = lower(${name})`, sql`lower(${venues.city}) NOT LIKE 'unknown%'`))
    .limit(2);
  return found.length === 1 ? found[0]! : null;
}

async function review(db: Database, userId: string, { pass, edits, choice }: z.infer<typeof reviewInput>) {
  const ticket = await ticketOf(db, pass, edits);
  const saved = await showWithPass(db, userId, pass.serialNumber);
  const result = await reviewOf(db, userId, ticket, saved?.id ?? choice);
  // This very pass is on a show whose day or place was changed since.
  if (saved && result.shows[0]?.id !== saved.id) return { open: false as const, status: 'imported' as const, showId: saved.id };
  return { open: true as const, ...result, /** This very pass is in their shows, so it can't be for another one. */ known: Boolean(saved) };
}

/** Tickets shared from Apple Wallet, reviewed like a forwarded one. */
export const walletRouter = router({
  review: protectedProcedure
    .input(reviewInput)
    .query(({ ctx, input }) => review(ctx.db, ctx.session.user.id, input)),

  save: protectedProcedure
    .input(
      reviewInput.extend({
        /** Made by the phone for a new show, so that sending it twice adds one. */
        id: z.string().uuid(),
        /** `seen` of the review on the screen. Anything else by now is refused as `changed`. */
        seen: z.string().max(64),
        clientToday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const now = await review(ctx.db, userId, input);
      if (!now.open) return { showId: now.showId, changed: false };
      const ticket = await ticketOf(ctx.db, input.pass, input.edits);
      if (now.seen !== input.seen || !ticket.date || ['date', 'time', 'which'].includes(now.step)) {
        return { showId: null, changed: true };
      }
      const time = cleanTime(ticket.time);
      const { showId, matched } = await saveTicket(
        ctx,
        { ...ticket, date: ticket.date },
        {
          ...ticketShow(ticket, ticket.date),
          id: input.id,
          clientToday: input.clientToday,
          sourceRefs: {
            wallet: {
              passTypeIdentifier: input.pass.passTypeIdentifier || null,
              serialNumber: input.pass.serialNumber,
              importedAt: new Date().toISOString(),
              // `shows.create` matches a pass itself otherwise, against the person's answer.
              reviewed: true,
            },
            ...(!input.edits?.ticketCount && { countUnsaid: true }),
            ...(time && { startTime: time }),
          },
        },
        // Exactly the show that was on the screen, or exactly none.
        now.shows[0]?.id ?? 'new',
      );
      log.info({ event: 'wallet.saved', userId, showId, matched }, 'Wallet ticket added');
      return { showId, changed: false };
    }),
});
