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
import { showAlertsOn } from '../show-alerts';
import { protectedProcedure, router } from '../trpc';

export const salesRouter = router({
  forShow: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(({ ctx, input }) => (showAlertsOn() ? salesCard(ctx.db, ctx.session.user.id, input.showId) : null)),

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
