/**
 * Ticket sales of a saved show, and reminders for them
 * (`../sale-reminders.ts`). No screen calls these yet, and they answer "not
 * found" until push notifications are set up.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { pushConfigured } from '../push/apns';
import { salesOfShow, setSaleReminder } from '../sale-reminders';
import { protectedProcedure, router } from '../trpc';

const salesProcedure = protectedProcedure.use(({ next }) => {
  if (!pushConfigured()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
  return next();
});

export const salesRouter = router({
  forShow: salesProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(({ ctx, input }) => salesOfShow(ctx.db, ctx.session.user.id, input.showId)),

  setReminder: salesProcedure
    .input(z.object({ showId: z.string().uuid(), saleId: z.string().uuid(), on: z.boolean() }))
    .mutation(({ ctx, input }) => setSaleReminder(ctx.db, ctx.session.user.id, input)),
});
