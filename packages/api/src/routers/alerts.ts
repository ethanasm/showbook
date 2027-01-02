/**
 * What somebody wants to hear about, and when (`../show-alerts.ts`). `get`
 * answers null while the screens are off, so that the apps show nothing.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { PRESALE_PROGRAMS } from '@showbook/shared';
import { getAlertSettings, muteShow, saveAlertSettings, showAlertsOn } from '../show-alerts';
import { protectedProcedure, router } from '../trpc';

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const alertsProcedure = protectedProcedure.use(({ next }) => {
  if (!showAlertsOn()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
  return next();
});

export const alertsRouter = router({
  get: protectedProcedure
    .input(z.object({ showId: z.string().uuid() }).optional())
    .query(({ ctx, input }) =>
      showAlertsOn() ? getAlertSettings(ctx.db, ctx.session.user.id, input?.showId, ctx.timeZone) : null),

  save: alertsProcedure
    .input(
      z.object({
        push: z.boolean(),
        dailyEmail: z.boolean(),
        follows: z.boolean(),
        seenArtists: z.boolean(),
        presalePrograms: z.array(z.string().max(PRESALE_PROGRAMS.maxLength)).max(PRESALE_PROGRAMS.max),
        quietStart: clock,
        quietEnd: clock,
      }).partial(),
    )
    .mutation(({ ctx, input }) =>
      saveAlertSettings(ctx.db, ctx.session.user.id, { ...input, timeZone: ctx.timeZone ?? undefined })),

  muteShow: alertsProcedure
    .input(z.object({ showId: z.string().uuid(), muted: z.boolean() }))
    .mutation(({ ctx, input }) => muteShow(ctx.db, ctx.session.user.id, input.showId, input.muted)),
});
