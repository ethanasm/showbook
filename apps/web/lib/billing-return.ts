import { completeCheckout, isRateLimited, refreshAccount, webBilling } from '@showbook/api';
import { db } from '@showbook/db';
import { child } from '@showbook/observability';

const log = child({ component: 'web.billing_return' });

/** Each call goes to Stripe and RevenueCat, and a page can be reloaded. */
function allowed(userId: string): boolean {
  return !isRateLimited(`subscription.return:${userId}`, { max: 60, windowMs: 10 * 60_000 });
}

/**
 * Record the payment behind the page Stripe returned to. True while it is paid,
 * or can't be ruled out, and isn't recorded yet. The page asks again until then,
 * and Stripe's webhook does the same job if nobody waits.
 */
export async function finishCheckout(userId: string, checkoutId: string): Promise<boolean> {
  if (!webBilling() || !/^cs_\w{1,200}$/.test(checkoutId)) return false;
  if (!allowed(userId)) return true;
  try {
    return (await completeCheckout(db, checkoutId, userId)) === 'pending';
  } catch (err) {
    log.error({ event: 'billing.return.failed', userId, err }, 'Could not record a checkout');
    return true;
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
