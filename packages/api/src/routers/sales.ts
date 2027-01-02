/**
 * Ticket sales of a saved show, and reminders for them
 * (`../sale-reminders.ts`). `forShow` answers null while the screens are off,
 * and a reminder needs push notifications to be set up.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { REMIND_BEFORE } from '@showbook/shared';
import { pushConfigured } from '../push/apns';
import { salesCard, setSaleReminder } from '../sale-reminders';
import { setShowDate, undatedShow } from '../undated-show';
import { showAlertsOn } from '../show-alerts';
import { protectedProcedure, router } from '../trpc';

export const salesRouter = router({
  forShow: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(({ ctx, input }) => (showAlertsOn() ? salesCard(ctx.db, ctx.session.user.id, input.showId) : null)),

  /** What a watched show without a date needs to get one. Null when it has one, and while the screens are off. */
  undated: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(({ ctx, input }) => (showAlertsOn() ? undatedShow(ctx.db, ctx.session.user.id, input.showId) : null)),

  setDate: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        choice: z.union([
          z.object({ performanceId: z.string().uuid() }),
          z.object({ date: z.string().date(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time must be HH:MM') }),
        ]),
      }),
    )
    .mutation(({ ctx, input }) => {
      if (!showAlertsOn()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
      return setShowDate(ctx.db, ctx.session.user.id, input.showId, input.choice);
    }),

  setReminder: protectedProcedure
    .input(
      z.object({
        showId: z.string().uuid(),
        saleId: z.string().uuid(),
        on: z.boolean(),
        minutesBefore: z.union([z.literal(REMIND_BEFORE[0]), z.literal(REMIND_BEFORE[1]), z.literal(REMIND_BEFORE[2])]).optional(),
      }),
    )
    .mutation(({ ctx, input }) => {
      // Turning one off always works.
      if (input.on && !(showAlertsOn() && pushConfigured())) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
      }
      return setSaleReminder(ctx.db, ctx.session.user.id, input);
    }),
});
