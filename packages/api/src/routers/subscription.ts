/**
 * The Showbook subscription (`../subscription.ts`). Paying on the website goes
 * through Stripe (`../billing`). The two test mutations stand in for a store
 * that isn't connected, and work only in test mode.
 */

import { TRPCError } from '@trpc/server';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { z } from 'zod';
import { userSubscriptions, users, type Database } from '@showbook/db';
import { child } from '@showbook/observability';
import { canSubscribe, needsSubscription, trialEnd, type SubscriptionPeriod, type SubscriptionState } from '@showbook/shared';
import { BillingProviderError } from '../billing/http';
import { billingMode } from '../billing/mode';
import {
  cancelSubscription,
  chargedIn,
  createCheckout,
  createCustomer,
  createPortal,
  expireOpenSessions,
  isRunning,
  listSubscriptions,
  showbookPrices,
} from '../billing/stripe';
import { refreshAccount } from '../billing/sync';
import { findWithdrawal, withdraw, withoutIntent } from '../billing/withdraw';
import { enforceRateLimit } from '../rate-limit';
import {
  canUseApp,
  getSubscriptionAccess,
  getSubscriptionStatus,
  isPretend,
  productFor,
  productPeriod,
  readSubscriptionStatus,
  sellsFor,
  subscriptionOffer,
  webBilling,
  type WebBilling,
} from '../subscription';
import { protectedProcedure, router } from '../trpc';

const log = child({ component: 'api.subscription' });

export function periodEnd(period: SubscriptionPeriod, from: Date): Date {
  const end = new Date(from);
  end.setUTCMonth(end.getUTCMonth() + (period === 'monthly' ? 1 : 12));
  // January 31 plus a month is the end of February, not the start of March.
  if (end.getUTCDate() !== from.getUTCDate()) end.setUTCDate(0);
  return end;
}

async function requireSubscriptions(db: Database, userId: string) {
  const access = await getSubscriptionAccess(db, userId);
  if (!access) throw new TRPCError({ code: 'NOT_FOUND', message: 'There is nothing to subscribe to.' });
  return access;
}

/** For the test buttons. In live mode they would open an account for nothing. */
async function requireTestMode(db: Database, userId: string) {
  const access = await requireSubscriptions(db, userId);
  if (billingMode() !== 'test') throw new TRPCError({ code: 'NOT_FOUND', message: 'There is nothing to test.' });
  return access;
}

/** Before anything that calls Stripe or RevenueCat. */
async function requireStripe(db: Database, userId: string): Promise<WebBilling> {
  await requireSubscriptions(db, userId);
  const billing = webBilling();
  if (!billing) throw new TRPCError({ code: 'NOT_FOUND', message: "You can't pay on the website yet." });
  enforceRateLimit(`subscription.billing:${userId}`, { max: 20, windowMs: 10 * 60_000 });
  return billing;
}

async function customerOf(db: Database, userId: string): Promise<string | null> {
  const [row] = await db
    .select({ customer: users.stripeCustomerId })
    .from(users)
    .where(eq(users.id, userId));
  return row?.customer ?? null;
}

async function ensureCustomer(
  db: Database,
  billing: WebBilling,
  userId: string,
  email: string | null,
): Promise<string> {
  const known = await customerOf(db, userId);
  if (known) return known;
  const made = await createCustomer(billing.stripeKey, userId, email);
  await db
    .update(users)
    .set({ stripeCustomerId: made })
    .where(and(eq(users.id, userId), isNull(users.stripeCustomerId)));
  // Another tab may have been first.
  return (await customerOf(db, userId)) ?? made;
}

/** Longer than the calls to Stripe can take. It only matters if the server stops half-way. */
const CLAIM_MS = 3 * 60_000;

async function claimBilling<T>(
  db: Database,
  userId: string,
  open: () => Promise<T>,
  { toPay }: { toPay: boolean },
): Promise<T> {
  const now = new Date();
  const until = new Date(now.getTime() + CLAIM_MS);
  const [claimed] = await db
    .update(users)
    .set({ checkoutBusyUntil: until, ...(toPay ? { checkoutStartedAt: now } : {}) })
    .where(
      and(
        eq(users.id, userId),
        or(isNull(users.checkoutBusyUntil), lt(users.checkoutBusyUntil, now)),
      ),
    )
    .returning({ id: users.id });
  if (!claimed) {
    throw new TRPCError({
      code: 'CONFLICT',
      message: 'This is already happening in another tab. Try again in a moment.',
    });
  }
  try {
    return await open();
  } finally {
    await db
      .update(users)
      .set({ checkoutBusyUntil: null })
      .where(and(eq(users.id, userId), eq(users.checkoutBusyUntil, until)));
  }
}

/** The store is still trying to charge for that one, so a second could cost twice. */
function refuseUnpaid(status: { state: SubscriptionState } | null): void {
  if (status?.state !== 'unpaid') return;
  throw new TRPCError({
    code: 'CONFLICT',
    message: "Your last payment didn't go through and is being tried again. Update your payment method instead.",
  });
}

/**
 * Before anything new is bought, here or from Apple. Left alone, Stripe could still
 * charge for one whose payment failed, also when it is due to be cancelled.
 */
async function stopUnpaid(billing: WebBilling, customer: string, userId: string): Promise<void> {
  for (const sub of await listSubscriptions(billing.stripeKey, customer)) {
    if (isRunning(sub)) {
      log.error({ event: 'billing.checkout.out_of_step', userId }, 'Stripe has a subscription that opens nothing');
      throw new TRPCError({
        code: 'CONFLICT',
        message: 'You already have a subscription. Wait a few minutes and try again.',
      });
    }
    await cancelSubscription(billing.stripeKey, sub.id);
  }
}

const period = z.enum(['monthly', 'yearly']);

export const subscriptionRouter = router({
  status: protectedProcedure.query(({ ctx }) =>
    getSubscriptionStatus(ctx.db, ctx.session.user.id, ctx.country),
  ),

  /** The address of Stripe's payment page. */
  checkout: protectedProcedure.input(z.object({ period })).mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const billing = await requireStripe(ctx.db, userId);
    // It may have been bought on the phone or in another tab.
    await refreshAccount(ctx.db, userId);
    const status = await readSubscriptionStatus(ctx.db, userId, ctx.country);
    refuseUnpaid(status);
    if (!status || !canSubscribe(status)) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'This account already has Showbook.' });
    }
    if (!status.soldOnWeb) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: "The website doesn't sell in this country." });
    }
    const { currency, monthly, yearly } = status.offer;
    const shown = input.period === 'yearly' ? yearly : monthly;
    const price = (await showbookPrices(billing.stripeKey, { fresh: true })).get(input.period);
    if (shown === null) throw new TRPCError({ code: 'BAD_REQUEST', message: 'There is no yearly price.' });
    const charged = chargedIn(price, currency);
    if (!price || charged !== Math.round(shown * 100)) {
      log.error(
        { event: 'billing.price_mismatch', period: input.period, currency, shown, charged },
        "Stripe's price is missing or isn't the one we show",
      );
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: "Couldn't open the payment page." });
    }

    const start = async () => {
      const customer = await ensureCustomer(ctx.db, billing, userId, status.email);
      await expireOpenSessions(billing.stripeKey, customer);
      await stopUnpaid(billing, customer, userId);
      return createCheckout(billing.stripeKey, {
        userId,
        customer,
        price: price.id,
        currency,
        trialDays: status.offer.trialDays,
      });
    };
    // One at a time for each account, or two tabs could each get a page to pay on.
    // A claim rather than a lock, which would hold a database connection for as
    // long as Stripe takes.
    const url = await claimBilling(ctx.db, userId, () =>
      start().catch(async (err: unknown) => {
        // The customer was deleted in Stripe, which people can ask Link for.
        const gone =
          err instanceof BillingProviderError && err.code === 'resource_missing' && err.param === 'customer';
        if (!gone) throw err;
        await ctx.db.update(users).set({ stripeCustomerId: null }).where(eq(users.id, userId));
        return start();
      }),
      { toPay: true },
    );
    log.info(
      { event: 'billing.checkout.started', userId, period: input.period, trialDays: status.offer.trialDays },
      'Checkout started',
    );
    return { url };
  }),

  /**
   * Read again what this account bought. The iPhone app calls it before Apple's
   * payment sheet, so nobody pays twice, and after it, so the app opens without
   * waiting for a webhook.
   */
  refresh: protectedProcedure
    .input(z.object({ buying: z.boolean() }).optional())
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      // A pretend subscription has no store to ask.
      const pretend = billingMode() === 'test' && webBilling() === null;
      const billing = pretend ? null : await requireStripe(ctx.db, userId);
      if (billing) await refreshAccount(ctx.db, userId);
      const access = await requireSubscriptions(ctx.db, userId);
      const open = !needsSubscription(access);
      if (!input?.buying || open || !billing) return { open };
      refuseUnpaid(access);
      const customer = await customerOf(ctx.db, userId);
      if (customer) {
        await claimBilling(ctx.db, userId, () => stopUnpaid(billing, customer, userId), { toPay: false });
        // A payment page left open in a browser could still be paid. Failing to
        // close it is no reason to refuse Apple's.
        await expireOpenSessions(billing.stripeKey, customer).catch((err: unknown) =>
          log.warn(
            { event: 'billing.checkout.not_closed', userId, err },
            'Could not close an open payment page before a purchase on the iPhone',
          ),
        );
      }
      return { open };
    }),

  /** The address of Stripe's page for cancelling, changing the card and paying a failed bill. */
  manage: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const billing = await requireStripe(ctx.db, userId);
    const customer = await customerOf(ctx.db, userId);
    if (!customer) {
      throw new TRPCError({ code: 'NOT_FOUND', message: "You didn't subscribe on the website." });
    }
    // Settings is closed to an account that has to pay first.
    const locked = !(await canUseApp(ctx.db, userId));
    return {
      url: await createPortal(billing.stripeKey, customer, locked ? '/subscribe' : '/preferences/subscription'),
    };
  }),

  /**
   * Whether this account can withdraw from a purchase on the website, until when
   * and what it gets back. Null when it can't: outside the EU and UK, or too late.
   */
  withdrawal: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const billing = webBilling();
    const customer = billing && (await customerOf(ctx.db, userId));
    if (!billing || !customer) return null;
    enforceRateLimit(`subscription.withdrawal:${userId}`, { max: 60, windowMs: 10 * 60_000 });
    const found = await findWithdrawal(billing, customer);
    if (!found) return null;
    const { until, refund } = found;
    return {
      until: until.toISOString(),
      refund: refund && withoutIntent(refund),
    };
  }),

  /** Ends the subscription now and refunds the last payment. */
  withdraw: protectedProcedure.mutation(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const billing = await requireStripe(ctx.db, userId);
    const customer = await customerOf(ctx.db, userId);
    const done =
      customer &&
      (await claimBilling(
        ctx.db,
        userId,
        async () => {
          const [account] = await ctx.db
            .select({ email: users.email })
            .from(users)
            .where(eq(users.id, userId));
          return withdraw(ctx.db, billing, { userId, email: account?.email ?? null, customer });
        },
        { toPay: false },
      ));
    if (!done) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'There is nothing to withdraw from.' });
    }
    return done;
  }),

  /** What a finished checkout does: a trial the first time, then a paid period. Charges nothing. */
  testSubscribe: protectedProcedure
    .input(z.object({ period, store: z.enum(['stripe', 'app_store']) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const { state, subscription } = await requireTestMode(ctx.db, userId);
      if (sellsFor(input.store)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'Use the payment page.' });
      }
      if (!canSubscribe({ state })) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'This account already has Showbook.' });
      }
      const now = new Date();
      const { trialDays, yearly } = subscriptionOffer(ctx.country);
      if (input.period === 'yearly' && yearly === null) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'There is no yearly price.' });
      }
      const isTrial = !subscription && trialDays > 0;
      const row = {
        productId: productFor(input.period),
        isTrial,
        periodStartedAt: now,
        expiresAt: isTrial ? trialEnd(trialDays, now) : periodEnd(input.period, now),
        paymentFailedAt: null,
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
      const { state, subscription } = await requireTestMode(ctx.db, userId);
      if (!subscription || canSubscribe({ state }) || !isPretend(subscription)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'There is no test subscription.' });
      }
      const now = new Date();
      const paid = {
        isTrial: false,
        periodStartedAt: now,
        expiresAt: periodEnd(productPeriod(subscription.productId) ?? 'monthly', now),
        paymentFailedAt: null,
      };
      const change = {
        trial_ends: paid,
        cancel: { willRenew: false },
        resume: { willRenew: true },
        payment_failed: { expiresAt: now, paymentFailedAt: now },
        payment_fixed: paid,
        end: { expiresAt: now, paymentFailedAt: null, willRenew: false },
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
