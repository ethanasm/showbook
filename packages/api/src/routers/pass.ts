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
import { accessPolicyOn } from '../billing/mode';
import { inboundEmailConfig } from '../inbound-email/config';
import { claimPass, passShows, prepareSetlist } from '../show-pass';
import { readSubscriptionStatus } from '../subscription';
import { protectedProcedure, router } from '../trpc';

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
      passAvailable: access.tier === 'free' && !held?.claimedAt,
      pass: pass ?? null,
      emailImport: inboundEmailConfig() !== null,
      subscription,
    };
  }),

  /** What the pass could go on. Looking uses nothing up. */
  shows: planProcedure.query(({ ctx }) => passShows(ctx.db, ctx.session.user.id)),

  claim: planProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const claimed = await claimPass(ctx.db, ctx.session.user.id, input.showId);
      void prepareSetlist(ctx.db, ctx.session.user.id, input.showId);
      return claimed;
    }),
});
