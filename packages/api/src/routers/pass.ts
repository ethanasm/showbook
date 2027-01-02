/**
 * What an account's plan includes, and its free pass for one show
 * (`../access-policy.ts`, `../show-pass.ts`). Behind the Pro screen, which
 * stays hidden while `status` is null: until plans apply, and for the demo.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { eq, showPasses } from '@showbook/db';
import type { PlanStatus } from '@showbook/shared';
import { getAccess } from '../access-policy';
import { followsOver } from '../active-follows';
import { accessPolicyOn } from '../billing/mode';
import { inboundEmailConfig } from '../inbound-email/config';
import { claimPass, confirmStart, lookAtTicket, passEmails, passShows, prepareSetlist } from '../show-pass';
import { readStorePlans, readSubscriptionStatus } from '../subscription';
import { protectedProcedure, router } from '../trpc';
import { usedPassBefore } from '../used-passes';

const planProcedure = protectedProcedure.use(({ next }) => {
  if (!accessPolicyOn()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
  return next();
});

export const passRouter = router({
  status: protectedProcedure.query(async ({ ctx }): Promise<PlanStatus | null> => {
    if (!accessPolicyOn()) return null;
    const userId = ctx.session.user.id;
    const subscription = await readSubscriptionStatus(ctx.db, userId, ctx.country);
    if (!subscription) return null;
    const access = await getAccess(ctx.db, userId);
    const [held] = await ctx.db
      .select({ claimedAt: showPasses.claimedAt })
      .from(showPasses)
      .where(eq(showPasses.userId, userId));
    const [pass] = access.tier === 'pass' ? await passShows(ctx.db, userId, { showId: access.showId }) : [];
    return {
      tier: access.tier,
      passAvailable: access.tier === 'free' && !held?.claimedAt && !(await usedPassBefore(ctx.db, userId)),
      pass: pass ?? null,
      passEmails: pass ? await passEmails(ctx.db, userId) : 0,
      emailImport: inboundEmailConfig() !== null,
      subscription,
      ...(await readStorePlans(ctx.db, userId)),
      followsOver: access.tier === 'pro' ? 0 : await followsOver(ctx.db, userId),
    };
  }),

  /** What the pass could go on. Looking uses nothing up. */
  shows: planProcedure.query(({ ctx }) => passShows(ctx.db, ctx.session.user.id)),

  /** One of two tickets that look the same, to find out which it is. Null when it no longer does. */
  ticket: planProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .query(({ ctx, input }) => lookAtTicket(ctx.db, ctx.session.user.id, input.showId)),

  /** The start read on that ticket, as the venue's clock shows it. */
  confirmStart: planProcedure
    .input(z.object({ showId: z.string().uuid(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }))
    .mutation(({ ctx, input }) => confirmStart(ctx.db, ctx.session.user.id, input.showId, input.time)),

  claim: planProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const claimed = await claimPass(ctx.db, ctx.session.user.id, input.showId);
      void prepareSetlist(ctx.db, ctx.session.user.id, input.showId);
      return claimed;
    }),
});
