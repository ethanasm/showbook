/**
 * The Showbook subscription: the shapes and words the website, the phone app
 * and the server share. The rules are in `packages/api/src/subscription.ts`.
 */

export type SubscriptionPeriod = 'monthly' | 'yearly';
export type SubscriptionStore = 'app_store' | 'stripe';
/**
 * `none` never subscribed and `ended` used to: neither can use the app. Nor can
 * `unpaid`, whose payment failed and is being tried again: it has to fix that one, not
 * buy another. `payment_problem` failed too, but has days left.
 * `included` is an account that has the app free for good.
 */
export type SubscriptionState =
  | 'none'
  | 'included'
  | 'trial'
  | 'active'
  | 'cancelled'
  | 'payment_problem'
  | 'unpaid'
  | 'ended';

/**
 * Euros or the country's own money in the EU, pounds in the UK, dollars everywhere
 * else. Amounts are in whole units: 2.99, not 299.
 */
export type SubscriptionCurrency =
  | 'usd'
  | 'eur'
  | 'gbp'
  | 'czk'
  | 'dkk'
  | 'huf'
  | 'pln'
  | 'ron'
  | 'sek';

export interface SubscriptionOffer {
  currency: SubscriptionCurrency;
  monthly: number;
  /** Null when there is no yearly price. */
  yearly: number | null;
  /** Length of the free trial. 0 when there is none, or this account had it. */
  trialDays: number;
  /** The App Store's own price, as it writes it ("€3.49"). Shown instead of the amounts above. */
  storePrice?: string;
}

export interface SubscriptionStatus {
  state: SubscriptionState;
  /** Where it is being paid for. Two when someone subscribed in both. */
  stores: SubscriptionStore[];
  /** True for a test subscription, which charges nobody. */
  sandbox: boolean;
  /** Nothing this server sells is charged. */
  testMode: boolean;
  /** True when the test buttons can change it: no store knows about it. */
  pretend: boolean;
  /** Whether subscribing on the website goes through Stripe. */
  webCheckout: boolean;
  /** False in a country the website doesn't sell in. Apple decides that for the iPhone. */
  soldOnWeb: boolean;
  /** RevenueCat's public key for buying on the iPhone. Null when Apple isn't connected. */
  appStoreKey: string | null;
  period: SubscriptionPeriod | null;
  /** ISO time the trial, the paid period or a failed payment ended it. */
  endsAt: string | null;
  /** The account a purchase would belong to. */
  email: string | null;
  offer: SubscriptionOffer;
}

type HasState = Pick<SubscriptionStatus, 'state'> | null | undefined;

/** Whether this account has to pay before it can use the app. */
export function needsSubscription(status: HasState): boolean {
  return canSubscribe(status) || status?.state === 'unpaid';
}

/** Whether it may buy one. Not while a store is still trying to charge for another. */
export function canSubscribe(status: HasState): boolean {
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

const SYMBOLS: Partial<Record<SubscriptionCurrency, string>> = { usd: '$', eur: '€', gbp: '£' };
/** Written after the amount. */
const UNITS: Partial<Record<SubscriptionCurrency, string>> = {
  czk: 'Kč',
  dkk: 'kr',
  huf: 'Ft',
  pln: 'zł',
  ron: 'lei',
  sek: 'kr',
};

export function subscriptionMoney(amount: number, currency: SubscriptionCurrency): string {
  const symbol = SYMBOLS[currency];
  if (symbol) return `${symbol}${amount.toFixed(2)}`;
  const digits = Number.isInteger(amount) ? 0 : 2;
  const number = amount.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${number} ${UNITS[currency] ?? currency.toUpperCase()}`;
}

/** Money going back. `paidIn` is the buyer's own money, such as SEK, when Stripe converted the price. */
export interface SubscriptionRefund {
  amount: number;
  currency: SubscriptionCurrency;
  paidIn?: string;
}

/** "€3.49", or "€3.49 (in SEK, as you paid it)" */
export function subscriptionRefund({ amount, currency, paidIn }: SubscriptionRefund): string {
  return `${subscriptionMoney(amount, currency)}${paidIn ? ` (in ${paidIn}, as you paid it)` : ''}`;
}

/** "€3.49 a month" */
export function subscriptionPrice(offer: SubscriptionOffer, period: SubscriptionPeriod): string {
  const amount = period === 'yearly' ? offer.yearly ?? 0 : offer.monthly;
  const price = offer.storePrice ?? subscriptionMoney(amount, offer.currency);
  return `${price} a ${period === 'monthly' ? 'month' : 'year'}`;
}

/** How long someone in the EU or UK has to withdraw and get their money back. */
export const WITHDRAWAL_DAYS = 14;

/** How many days before a yearly payment our own reminder goes out. UK law wants it, and the number on the page. */
export const YEARLY_REMINDER_DAYS = { trial: 10, renewal: 35 };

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
    case 'unpaid':
      return 'Payment failed';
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
    case 'unpaid':
      return "Update your payment method to keep using Showbook. Your shows are still here.";
    case 'ended':
      return 'Your subscription has ended. Your shows are still here and come back when you subscribe.';
    default:
      return null;
  }
}

/**
 * What the dialog after subscribing says, or null when the account isn't one that
 * just subscribed. `settings` is what the app calls the screen with the subscription.
 */
export function subscriptionThanks(
  status: SubscriptionStatus | null | undefined,
  settings: 'Settings' | 'Me',
): { title: string; lines: string[] } | null {
  if (!status?.endsAt || (status.state !== 'trial' && status.state !== 'active')) return null;
  const day = subscriptionDay(status.endsAt);
  const inTime = status.stores[0] === 'app_store' ? APPLE_CANCEL_BY : 'before then';
  return {
    title: 'Thank you for subscribing',
    lines: [
      status.state === 'trial'
        ? `Your free trial has started. The first charge is on ${day}, unless you cancel ${inTime}.`
        : `Your subscription is running and renews on ${day}.`,
      `${SUBSCRIPTION_ACCOUNT_NOTE} You can see or cancel it any time under ${settings}, Subscription.`,
    ],
  };
}

/** Apple may charge for a trial cancelled later: https://support.apple.com/en-us/118428 */
const APPLE_CANCEL_BY = 'at least 24 hours before the trial ends';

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
  const price = subscriptionPrice(offer, period);
  const where =
    boughtOn === 'web'
      ? 'Cancel any time in Showbook under Settings, Manage subscription.'
      : "Cancel any time in your iPhone's Settings, under your name and Subscriptions.";
  // The law in the EU and UK: a price with the tax in it, the right to withdraw,
  // and when the reminders come. In the US the website's seller adds tax on top,
  // and Apple's price includes it.
  const local = offer.currency !== 'usd';
  const tax = local ? ', VAT included' : boughtOn === 'web' ? ' plus tax where it applies' : '';
  const rights = local ? buyerRights(offer, period, boughtOn) : [];
  if (offer.trialDays === 0) {
    return [
      `${price}${tax}, charged today and every ${period === 'monthly' ? 'month' : 'year'} until you cancel.`,
      where,
      ...rights,
    ];
  }
  const day = subscriptionDay(trialEnd(offer.trialDays, now).toISOString());
  return [
    `Free for ${offer.trialDays} days. Then ${price}${tax}, starting ${day}, until you cancel.`,
    `Cancel ${boughtOn === 'iphone' ? APPLE_CANCEL_BY : `before ${day}`} and you pay nothing. ${where}`,
    ...rights,
  ];
}

function buyerRights(
  offer: SubscriptionOffer,
  period: SubscriptionPeriod,
  boughtOn: 'web' | 'iphone',
): string[] {
  const starts = [
    'subscribing',
    ...(offer.trialDays > 0 ? ['the first payment'] : []),
    ...(period === 'yearly' ? ['each yearly renewal'] : []),
  ];
  const withdraw =
    `You can withdraw within ${WITHDRAWAL_DAYS} days of ${listed(starts)} for a full refund${boughtOn === 'iphone' ? ' from Apple' : ''}.`;
  // Apple doesn't say what it sends.
  if (boughtOn === 'iphone') return [withdraw];
  // Stripe's own emails, and ours for a yearly plan in the UK. A monthly plan gets one
  // twice a year only there.
  const often = offer.currency === 'gbp' ? 'about every six months' : 'about once a year';
  const { trial, renewal } = YEARLY_REMINDER_DAYS;
  const ours = offer.currency === 'gbp' && period === 'yearly';
  const reminders = [
    // No number for a trial too short to keep to it.
    ...(offer.trialDays > 0
      ? [`${ours && offer.trialDays > trial ? `${trial} days ` : ''}before the trial ends`]
      : []),
    period === 'yearly' ? `${ours ? `${renewal} days ` : ''}before each yearly renewal` : often,
  ];
  return [
    withdraw,
    `You get an email reminder ${listed(reminders)}.`,
  ];
}

function listed(parts: string[]): string {
  return parts.length < 2 ? parts.join() : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** It has to say that it leads to paying: without that, an EU or UK buyer isn't bound. */
export function subscribeLabel(offer: SubscriptionOffer, period: SubscriptionPeriod): string {
  const price = subscriptionPrice(offer, period);
  return offer.trialDays > 0 ? `Start free trial, then ${price}` : `Subscribe and pay ${price}`;
}

/** Where the payments go, or null when nobody is paying. */
export function subscriptionStoreNote({ stores }: Pick<SubscriptionStatus, 'stores'>): string | null {
  if (stores.length === 0) return null;
  if (stores.length > 1) {
    return 'You have two subscriptions, one from the website and one through Apple. You only need one.';
  }
  return stores[0] === 'stripe' ? 'You subscribed on the website.' : 'You subscribed through Apple.';
}

/** Where Apple's customers cancel or change it. Opens Apple's own screen on an iPhone. */
export const APPLE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions';

/** Only Apple can cancel these, and it goes on charging for a deleted account. */
export const APPLE_DELETE_NOTE =
  "Deleting your account doesn't cancel your subscription with Apple. Cancel it there first, or Apple keeps charging you.";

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
    case 'unpaid':
      return [{ event: 'payment_fixed', label: 'The payment goes through' }, end];
    default:
      return [];
  }
}
