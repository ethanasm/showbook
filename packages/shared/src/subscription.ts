/**
 * The Showbook subscription: the shapes and words the website, the phone app
 * and the server share. The rules are in `packages/api/src/subscription.ts`.
 */

export type SubscriptionPeriod = 'monthly' | 'yearly';
export type SubscriptionStore = 'app_store' | 'stripe';
/**
 * `none` never subscribed and `ended` used to: neither can use the app.
 * `included` is an account that has the app free for good.
 */
export type SubscriptionState =
  | 'none'
  | 'included'
  | 'trial'
  | 'active'
  | 'cancelled'
  | 'payment_problem'
  | 'ended';

export interface SubscriptionOffer {
  monthlyUsd: number;
  /** Null when there is no yearly price. */
  yearlyUsd: number | null;
  /** Length of the free trial. 0 when there is none, or this account had it. */
  trialDays: number;
}

export interface SubscriptionStatus {
  state: SubscriptionState;
  /** Where it is being paid for. Two when someone subscribed in both. */
  stores: SubscriptionStore[];
  /** True for a test subscription, which charges nobody. */
  sandbox: boolean;
  /** True when the test buttons can change it: no store knows about it. */
  pretend: boolean;
  /** Whether subscribing on the website goes through Stripe. */
  webCheckout: boolean;
  period: SubscriptionPeriod | null;
  /** ISO time the trial, the paid period or the extra time after a failed payment ends. */
  endsAt: string | null;
  /** The account a purchase would belong to. */
  email: string | null;
  offer: SubscriptionOffer;
}

/** Whether this account has to subscribe before it can use the app. */
export function needsSubscription(status: Pick<SubscriptionStatus, 'state'> | null | undefined): boolean {
  return status?.state === 'none' || status?.state === 'ended';
}

/** True for the refusal a call gets from an account that has to subscribe. */
export function isSubscriptionRequired(err: unknown): boolean {
  const data = (err as { data?: { subscriptionRequired?: unknown } } | null | undefined)?.data;
  return data?.subscriptionRequired === true;
}

/** "Jan 30, 2027", in UTC so every device names the same day. */
export function subscriptionDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function subscriptionPrice(usd: number, period: SubscriptionPeriod): string {
  return `$${usd.toFixed(2)} a ${period === 'monthly' ? 'month' : 'year'}`;
}

/** One line on where the account stands: the detail of the Settings row. */
export function subscriptionSummary(status: SubscriptionStatus): string {
  const day = status.endsAt ? subscriptionDay(status.endsAt) : '';
  switch (status.state) {
    case 'included':
      return 'Free with your account';
    case 'trial':
      return `Free trial, first charge ${day}`;
    case 'active':
      return `Renews ${day}`;
    case 'cancelled':
      return `Cancelled, ends ${day}`;
    case 'payment_problem':
      return `Payment failed, ends ${day}`;
    case 'ended':
      return 'Ended';
    case 'none':
      return 'Not subscribed';
  }
}

/** A longer explanation for the subscription page, or null when there is nothing to add. */
export function subscriptionNotice(status: SubscriptionStatus): string | null {
  const day = status.endsAt ? subscriptionDay(status.endsAt) : '';
  switch (status.state) {
    case 'included':
      return 'Your account has Showbook free for good.';
    case 'cancelled':
      return `You can use Showbook until ${day}. Your shows are kept after that.`;
    case 'payment_problem':
      return `The last payment didn't go through. Update your payment method to keep using Showbook after ${day}.`;
    case 'ended':
      return 'Your subscription has ended. Your shows are still here and come back when you subscribe.';
    default:
      return null;
  }
}

const DAY_MS = 86_400_000;

/** When a trial started at `now` turns into the first charge. */
export function trialEnd(trialDays: number, now: Date): Date {
  return new Date(now.getTime() + trialDays * DAY_MS);
}

/**
 * What someone agrees to by subscribing: when the first charge is, how much,
 * and how to stop it. Shown above the button, never behind a link.
 */
export function subscriptionTerms(
  offer: SubscriptionOffer,
  period: SubscriptionPeriod,
  boughtOn: 'web' | 'iphone',
  now: Date,
): string[] {
  const price = subscriptionPrice(period === 'yearly' ? offer.yearlyUsd ?? 0 : offer.monthlyUsd, period);
  const where =
    boughtOn === 'web'
      ? 'Cancel any time in Showbook under Settings, Manage subscription.'
      : "Cancel any time in your iPhone's Settings, under your name and Subscriptions.";
  // The website's seller adds tax on top. Apple's price includes it.
  const tax = boughtOn === 'web' ? ' plus tax where it applies' : '';
  if (offer.trialDays === 0) {
    return [
      `${price}${tax}, charged today and every ${period === 'monthly' ? 'month' : 'year'} until you cancel.`,
      where,
    ];
  }
  const day = subscriptionDay(trialEnd(offer.trialDays, now).toISOString());
  return [
    `Free for ${offer.trialDays} days. Then ${price}${tax}, starting ${day}, until you cancel.`,
    `Cancel before ${day} and you pay nothing. ${where}`,
  ];
}

export function subscribeLabel(offer: SubscriptionOffer): string {
  return offer.trialDays > 0 ? `Start ${offer.trialDays}-day free trial` : 'Subscribe';
}

/** Where the payments go, or null when nobody is paying. */
export function subscriptionStoreNote({ stores }: Pick<SubscriptionStatus, 'stores'>): string | null {
  if (stores.length === 0) return null;
  if (stores.length > 1) {
    return 'You have two subscriptions, one from the website and one through Apple. You only need one.';
  }
  return stores[0] === 'stripe' ? 'You subscribed on the website.' : 'You subscribed through Apple.';
}

/** The subscription belongs to the Showbook account, not to a device or an Apple ID. */
export const SUBSCRIPTION_ACCOUNT_NOTE = 'One subscription covers the website and the iPhone app.';

export type SubscriptionTestEvent =
  | 'trial_ends'
  | 'cancel'
  | 'resume'
  | 'payment_failed'
  | 'payment_fixed'
  | 'end';

/** What can happen next to a test subscription, for the test buttons. */
export function subscriptionTestEvents(
  state: SubscriptionState,
): { event: SubscriptionTestEvent; label: string }[] {
  const end = { event: 'end' as const, label: 'It ends' };
  switch (state) {
    case 'trial':
      return [
        { event: 'trial_ends', label: 'The trial ends and you pay' },
        { event: 'payment_failed', label: 'The first payment fails' },
        { event: 'cancel', label: 'You cancel' },
        end,
      ];
    case 'active':
      return [
        { event: 'cancel', label: 'You cancel' },
        { event: 'payment_failed', label: 'A payment fails' },
        end,
      ];
    case 'cancelled':
      return [{ event: 'resume', label: 'You resume it' }, end];
    case 'payment_problem':
      return [{ event: 'payment_fixed', label: 'The payment goes through' }, end];
    default:
      return [];
  }
}
