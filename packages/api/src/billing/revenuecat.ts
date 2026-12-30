/**
 * RevenueCat keeps the record of who paid, from both Stripe and Apple. Its
 * answer lists subscriptions by product id: Apple's is our own id, Stripe's is
 * a `prod_` or `price_` id that Stripe made up.
 */

import { z } from 'zod';
import { BillingProviderError, requestJson } from './http';

const API = 'https://api.revenuecat.com/v1';

const date = z.coerce.date();
const optionalDate = z.string().nullish().transform((raw) => (raw ? new Date(raw) : null));

const purchaseSchema = z.object({
  store: z.string(),
  is_sandbox: z.boolean(),
  /** `trial`, `intro` or `normal`. */
  period_type: z.string(),
  purchase_date: date,
  expires_date: date,
  billing_issues_detected_at: optionalDate,
  unsubscribe_detected_at: optionalDate,
  refunded_at: optionalDate,
});
export type Purchase = z.infer<typeof purchaseSchema> & { productId: string };

const customerSchema = z.object({
  subscriber: z.object({ subscriptions: z.record(z.string(), z.unknown()) }),
});

/** What this account has bought. RevenueCat makes the customer if it is new. */
export async function getPurchases(key: string, userId: string, until?: number): Promise<Purchase[]> {
  const init = { headers: { Authorization: `Bearer ${key}` } };
  const answer = await requestJson('revenuecat', customerUrl(userId), init, until);
  const { subscriptions } = customerSchema.parse(answer).subscriber;
  return Object.entries(subscriptions).flatMap(([productId, raw]) => {
    // One without an end, or from a store we don't sell in, isn't ours.
    if ((raw as { expires_date?: unknown } | null)?.expires_date == null) return [];
    return [{ ...purchaseSchema.parse(raw), productId }];
  });
}

/**
 * Tell RevenueCat whose Stripe subscription this is. It ignores the ones nobody
 * reports, which keeps the apps on the Stripe account apart. Reporting it again
 * makes RevenueCat read it from Stripe again. Only `tell.ts` calls this: two at
 * once for the same subscription, and the second is refused with 429.
 */
export async function reportStripePurchase(
  stripeAppKey: string,
  userId: string,
  subscriptionId: string,
  until?: number,
): Promise<void> {
  const init = {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${stripeAppKey}`,
      'Content-Type': 'application/json',
      'X-Platform': 'stripe',
    },
    body: JSON.stringify({ app_user_id: userId, fetch_token: subscriptionId }),
  };
  await requestJson('revenuecat', `${API}/receipts`, init, until);
}

export async function deleteCustomer(key: string, userId: string): Promise<void> {
  try {
    await requestJson('revenuecat', customerUrl(userId), {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${key}` },
    });
  } catch (err) {
    if (!(err instanceof BillingProviderError && err.status === 404)) throw err;
  }
}

function customerUrl(userId: string): string {
  return `${API}/subscribers/${encodeURIComponent(userId)}`;
}
