import { boolean, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './users';

// A user's subscriptions, one row per store and sandbox flag, so paying in one
// store never overwrites the other. Read them through
// packages/api/src/subscription.ts, which checks the dates.
export const userSubscriptions = pgTable(
  'user_subscriptions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    store: text('store').$type<'app_store' | 'stripe'>().notNull(),
    // A purchase that charged nobody.
    sandbox: boolean('sandbox').notNull(),
    // `showbook_monthly` or `showbook_yearly`; Apple's id as it is. Stripe
    // makes its own `prod_` and `price_` ids, which are matched to these.
    productId: text('product_id').notNull(),
    // True until the first charge.
    isTrial: boolean('is_trial').notNull().default(false),
    periodStartedAt: timestamp('period_started_at', { withTimezone: true }).notNull(),
    // End of the trial, or of the period that has been paid for.
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    // Set by a failed payment, for the message. It never extends access.
    paymentFailedAt: timestamp('payment_failed_at', { withTimezone: true }),
    // False once the user cancels. The app stays open to `expiresAt`.
    willRenew: boolean('will_renew').notNull().default(true),
    // The payment (`expiresAt`) whose reminder went out, or needs none.
    remindedFor: timestamp('reminded_for', { withTimezone: true }),
    // The billing address's country, for a purchase on the website. Two letters.
    billedIn: text('billed_in'),
    // Stripe subscriptions paid back in full. Nothing opens the app for them again.
    refundedIds: text('refunded_ids').array().notNull().default([]),
    // A change to a Stripe purchase that RevenueCat still has to be told of.
    untoldSince: timestamp('untold_since', { withTimezone: true }),
    // Someone is telling it. Runs out by itself when the server stops half-way.
    tellingUntil: timestamp('telling_until', { withTimezone: true }),
    lastEventAt: timestamp('last_event_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.store, t.sandbox] })],
);

// Who has had a free trial, so deleting the account doesn't earn another. A
// keyed hash of the email and of each sign-in, never the values themselves, and
// it outlives the account. Written by packages/api/src/billing/trials.ts, and for
// the free show pass, hashed with another key, by packages/api/src/used-passes.ts.
export const usedTrials = pgTable('used_trials', {
  identityHash: text('identity_hash').primaryKey(),
  usedAt: timestamp('used_at', { withTimezone: true }).defaultNow().notNull(),
});
