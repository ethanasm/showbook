import { completeCheckout, isRateLimited, refreshAccount, webBilling } from '@showbook/api';
import { db } from '@showbook/db';
import { child } from '@showbook/observability';

const log = child({ component: 'web.billing_return' });

/** Each call goes to Stripe and RevenueCat, and a page can be reloaded. */
function allowed(userId: string): boolean {
  return !isRateLimited(`subscription.return:${userId}`, { max: 60, windowMs: 10 * 60_000 });
}

/**
 * Record the payment behind the page Stripe returned to. `confirming` while it is
 * paid, or can't be ruled out, and isn't recorded yet: the page asks again until
 * then, and Stripe's webhook does the same job if nobody waits. `not_paid`: the
 * payment was refused, so nothing was bought.
 */
export async function finishCheckout(
  userId: string,
  checkoutId: string,
): Promise<'done' | 'confirming' | 'not_paid'> {
  if (!webBilling() || !/^cs_\w{1,200}$/.test(checkoutId)) return 'done';
  if (!allowed(userId)) return 'confirming';
  try {
    const recorded = await completeCheckout(db, checkoutId, userId);
    return recorded === 'pending' ? 'confirming' : recorded === 'not_paid' ? 'not_paid' : 'done';
  } catch (err) {
    log.error({ event: 'billing.return.failed', userId, err }, 'Could not record a checkout');
    return 'confirming';
  }
}

/** RevenueCat can take two hours to hear of a cancellation by itself. */
export async function refreshSubscription(userId: string | undefined): Promise<void> {
  if (!userId || !webBilling() || !allowed(userId)) return;
  try {
    await refreshAccount(db, userId);
  } catch (err) {
    log.warn({ event: 'billing.refresh.failed', userId, err }, 'Could not refresh a subscription');
  }
}
