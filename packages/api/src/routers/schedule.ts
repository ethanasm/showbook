/** Schedule changes, reminders about them and the private calendar (`../schedule/`). Off unless `SCHEDULE_CHANGES=on`. */

import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { shows } from '@showbook/db';
import { PlanRequiredError } from '../daily-limit';
import { calendarAccess, openFeed, revokeFeed } from '../schedule/calendar';
import { acknowledgeChanges } from '../schedule/changes';
import { scheduleChangesOn } from '../schedule/night';
import { calendarPage, scheduleOfShow } from '../schedule/read';
import { setDeliveryReminder, setRefundReminder } from '../schedule/reminders';
import { protectedProcedure, router } from '../trpc';

const scheduleProcedure = protectedProcedure.use(({ next }) => {
  if (!scheduleChangesOn()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
  return next();
});
const showId = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)), 'Not a date');

export const scheduleRouter = router({
  /** Null while it is off, so that the show page can ask without an error. */
  forShow: protectedProcedure
    .input(z.object({ showId }))
    .query(({ ctx, input }) => (scheduleChangesOn() ? scheduleOfShow(ctx.db, ctx.session.user.id, input.showId) : null)),

  acknowledge: scheduleProcedure.input(z.object({ showId, changeId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    const [own] = await ctx.db
      .select({ id: shows.id })
      .from(shows)
      .where(and(eq(shows.id, input.showId), eq(shows.userId, ctx.session.user.id)));
    if (!own) throw new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' });
    await acknowledgeChanges(ctx.db, input.showId, input.changeId);
  }),

  setRefundReminder: scheduleProcedure
    .input(z.object({ showId, on: z.boolean() }))
    .mutation(({ ctx, input }) => setRefundReminder(ctx.db, ctx.session.user.id, input)),

  setDeliveryReminder: scheduleProcedure
    .input(z.object({ showId, date: day.nullable() }))
    .mutation(({ ctx, input }) => setDeliveryReminder(ctx.db, ctx.session.user.id, input)),

  /** Null while it is off, for the row in Settings. */
  calendar: protectedProcedure
    .input(z.object({ showId: showId.optional() }))
    .query(({ ctx, input }) => (scheduleChangesOn() ? calendarPage(ctx.db, ctx.session.user.id, input.showId) : null)),

  subscribe: scheduleProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    if ((await calendarAccess(ctx.db, userId)).tier === 'free') {
      const cause = new PlanRequiredError('ai');
      throw new TRPCError({ code: 'FORBIDDEN', message: cause.message, cause });
    }
    return { url: await openFeed(ctx.db, userId) };
  }),

  revoke: scheduleProcedure.mutation(({ ctx }) => revokeFeed(ctx.db, ctx.session.user.id)),
});
