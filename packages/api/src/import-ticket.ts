/**
 * Adding one reviewed ticket: to the show it is for, or as a show of its own.
 * Used by forwarded emails and Wallet passes.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import type { EmailImportTicket } from '@showbook/db';
import { InputMaxLength } from '@showbook/shared';
import { matchOrAsk } from './import-review';
import { showsRouter } from './routers/shows';
import { addToSavedShow, keepStart, savedShows, ticketValues } from './saved-show-tickets';
import type { Context } from './trpc';

/** A saved show, or a show of its own. */
export const choiceSchema = z.union([z.string().uuid(), z.literal('new')]);

/**
 * The same mapping the Gmail and setlist.fm review flows send to
 * `shows.create`. Model output is clamped to the create schema's limits so
 * an over-long seat string cannot fail the whole import.
 */
export function ticketShow(ticket: EmailImportTicket, date: string) {
  return {
    kind: ticket.kind_hint ?? ('concert' as const),
    headliner: { name: ticket.headliner.slice(0, InputMaxLength.performerName) },
    venue: {
      name: (ticket.venue_name ?? 'Unknown Venue').slice(0, InputMaxLength.venueName),
      city: (ticket.venue_city ?? 'Unknown').slice(0, InputMaxLength.venueCity),
      stateRegion: ticket.venue_state?.slice(0, InputMaxLength.venueRegion) ?? undefined,
    },
    date,
    // It is a ticket, with or without a seat or a price. Left out, it would be
    // filed as watching, which the nightly job deletes once the date has passed.
    hasTickets: true,
    ...ticketValues(ticket),
    productionName: ticket.production_name?.slice(0, InputMaxLength.productionName) ?? undefined,
  };
}

type ShowInput = Parameters<ReturnType<typeof showsRouter.createCaller>['create']>[0];

/**
 * `choice` is the show the person agreed to, or `new`. Without one it goes on
 * the show it certainly fits, if there is one. Throws when the chosen show
 * doesn't fit or exist any more: a new show is not what was asked for.
 */
export async function saveTicket(
  ctx: Context,
  ticket: EmailImportTicket & { date: string },
  input: ShowInput & { date: string; ticketCount: number },
  choice?: string,
): Promise<{ showId: string | null; matched: boolean }> {
  const userId = ctx.session!.user.id;
  const match = await matchOrAsk(ctx.db, ticket, await savedShows(ctx.db, userId, [ticket.date]));
  const fits = match.kind === 'match' ? [match.show] : match.kind === 'ask' ? match.shows : [];
  const chosen = choice !== undefined && choice !== 'new';
  const target = choice ? fits.find((s) => s.id === choice) : match.kind === 'match' ? match.show : undefined;
  if (chosen && !target) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'That show does not fit this ticket any more.' });
  }
  // On the page the saved show's start was on the ticket, so that is the one that stays.
  const adding = target && choice ? keepStart(target, input) : input;
  if (target && (await addToSavedShow(ctx.db, userId, target, adding))) return { showId: target.id, matched: true };
  // Deleted this moment.
  if (chosen) throw new TRPCError({ code: 'NOT_FOUND', message: 'That show is not here any more.' });
  return { showId: (await showsRouter.createCaller(ctx).create(input))?.id ?? null, matched: false };
}
