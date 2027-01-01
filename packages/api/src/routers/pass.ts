/**
 * What an account's plan includes, and its free pass for one show
 * (`../access-policy.ts`, `../show-pass.ts`). Nothing calls these yet, and
 * they answer "not found" until plans apply.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { eq, showPasses } from '@showbook/db';
import { getAccess } from '../access-policy';
import { accessPolicyOn } from '../billing/mode';
import { claimPass } from '../show-pass';
import { protectedProcedure, router } from '../trpc';

const planProcedure = protectedProcedure.use(({ next }) => {
  if (!accessPolicyOn()) throw new TRPCError({ code: 'NOT_FOUND', message: 'Not available' });
  return next();
});

export const passRouter = router({
  status: planProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const access = await getAccess(ctx.db, userId);
    const [held] = await ctx.db
      .select({ claimedAt: showPasses.claimedAt })
      .from(showPasses)
      .where(eq(showPasses.userId, userId));
    return {
      tier: access.tier,
      passShowId: access.tier === 'pass' ? access.showId : null,
      passEndsAt: access.tier === 'pass' ? access.endsAt : null,
      passAvailable: access.tier === 'free' && !held?.claimedAt,
    };
  }),

  claim: planProcedure
    .input(z.object({ showId: z.string().uuid() }))
    .mutation(({ ctx, input }) => claimPass(ctx.db, ctx.session.user.id, input.showId)),
});
