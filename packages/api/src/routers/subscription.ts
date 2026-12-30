/**
 * The Showbook subscription (`../subscription.ts`). There is no way to pay
 * yet: the two test mutations stand in for a store, and work only in test mode.
 */

import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { userSubscriptions, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { needsSubscription, trialEnd, type SubscriptionPeriod } from '@showbook/shared';
import {
  getSubscriptionAccess,
  getSubscriptionStatus,
  GRACE_DAYS,
  productFor,
  productPeriod,
  subscriptionOffer,
} from '../subscription';
import { protectedProcedure, router } from '../trpc';

const log = child({ component: 'api.subscription' });

const DAY_MS = 86_400_000;

export function periodEnd(period: SubscriptionPeriod, from: Date): Date {
  const end = new Date(from);
  end.setUTCMonth(end.getUTCMonth() + (period === 'monthly' ? 1 : 12));
  // January 31 plus a month is the end of February, not the start of March.
  if (end.getUTCDate() !== from.getUTCDate()) end.setUTCDate(0);
  return end;
}

async function requireTestMode(db: Database, userId: string) {
  const access = await getSubscriptionAccess(db, userId);
  if (!access) throw new TRPCError({ code: 'NOT_FOUND', message: 'There is nothing to subscribe to.' });
  return access;
}

export const subscriptionRouter = router({
  status: protectedProcedure.query(({ ctx }) => getSubscriptionStatus(ctx.db, ctx.session.user.id)),

  /** What a finished checkout does: a trial the first time, then a paid period. Charges nothing. */
  testSubscribe: protectedProcedure
    .input(z.object({ period: z.enum(['monthly', 'yearly']), store: z.enum(['stripe', 'app_store']) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const { state, subscription } = await requireTestMode(ctx.db, userId);
      if (!needsSubscription({ state })) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'This account already has Showbook.' });
      }
      const now = new Date();
      const { trialDays, yearlyUsd } = subscriptionOffer();
      if (input.period === 'yearly' && yearlyUsd === null) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'There is no yearly price.' });
      }
      const isTrial = !subscription && trialDays > 0;
      const row = {
        productId: productFor(input.period),
        isTrial,
        periodStartedAt: now,
        expiresAt: isTrial ? trialEnd(trialDays, now) : periodEnd(input.period, now),
        graceUntil: null,
        willRenew: true,
        updatedAt: now,
      };
      await ctx.db
        .insert(userSubscriptions)
        .values({ userId, store: input.store, sandbox: true, ...row })
        .onConflictDoUpdate({
          target: [userSubscriptions.userId, userSubscriptions.store, userSubscriptions.sandbox],
          set: row,
        });
      log.info(
        { event: 'subscription.test_started', userId, ...input, isTrial },
        'Test subscription started',
      );
      return { ok: true };
    }),

  /** What the store reports later: the first charge, a cancellation, a failed payment, the end. */
  testEvent: protectedProcedure
    .input(
      z.object({
        event: z.enum(['trial_ends', 'cancel', 'resume', 'payment_failed', 'payment_fixed', 'end']),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const [subscription] = (await requireTestMode(ctx.db, userId)).running;
      if (!subscription?.sandbox) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'There is no test subscription.' });
      }
      const now = new Date();
      const paid = {
        isTrial: false,
        periodStartedAt: now,
        expiresAt: periodEnd(productPeriod(subscription.productId) ?? 'monthly', now),
        graceUntil: null,
      };
      const change = {
        trial_ends: paid,
        cancel: { willRenew: false },
        resume: { willRenew: true },
        payment_failed: {
          isTrial: false,
          expiresAt: now,
          // Only a renewal gets extra time, or a card that never works buys it.
          graceUntil: subscription.isTrial
            ? null
            : new Date(now.getTime() + GRACE_DAYS * DAY_MS),
        },
        payment_fixed: paid,
        end: { expiresAt: now, graceUntil: null },
      }[input.event];
      await ctx.db
        .update(userSubscriptions)
        .set({ ...change, updatedAt: now })
        .where(
          and(
            eq(userSubscriptions.userId, userId),
            eq(userSubscriptions.store, subscription.store),
            eq(userSubscriptions.sandbox, true),
          ),
        );
      log.info({ event: 'subscription.test_event', userId, change: input.event }, 'Test subscription changed');
      return { ok: true };
    }),
});
