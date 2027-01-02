/**
 * The few Stripe calls the subscription needs. Stripe's Managed Payments sells
 * it: Stripe's company Link is the seller, so it handles tax, receipts and
 * refunds, and it refuses some Checkout settings (automatic tax and payment
 * method types among them), so don't add those.
 *
 * One Stripe account sells several apps, and test servers share one sandbox. So
 * everything made here is marked with the app and the server's address, and a
 * finished checkout is checked for both.
 */

import { randomUUID } from 'node:crypto';
import type { SubscriptionCurrency, SubscriptionPeriod } from '@showbook/shared';
import { BillingProviderError, requestJson } from './http';

const API = 'https://api.stripe.com/v1';
/** Pinned. Setting `browser_binding` on the billing page needs this one or later. */
const VERSION = '2026-12-16.endive';
const APP = 'showbook';

export function siteUrl(): string {
  return (process.env.NEXTAUTH_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
}

function mark(userId: string) {
  return { app: APP, app_user_id: userId, server: siteUrl() };
}

/** The account something was made for, or null when this server didn't make it. */
export function markedFor(metadata: Record<string, string> | null): string | null {
  if (metadata?.app !== APP || metadata.server !== siteUrl()) return null;
  return metadata.app_user_id ?? null;
}

type Params = { [key: string]: string | number | boolean | Params | Params[] | undefined };

/** Stripe's form encoding: `a[b]=1`, `a[0][b]=1`. */
function encode(params: Params, prefix = ''): [string, string][] {
  return Object.entries(params).flatMap(([key, value]): [string, string][] => {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === undefined) return [];
    if (typeof value !== 'object') return [[name, String(value)]];
    return encode({ ...value } as Params, name);
  });
}

async function call<T>(
  key: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  params: Params = {},
): Promise<T> {
  const form = new URLSearchParams(encode(params)).toString();
  const inUrl = method !== 'POST' && form;
  return (await requestJson('stripe', `${API}${path}${inUrl ? `?${form}` : ''}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      'Stripe-Version': VERSION,
      ...(method === 'POST'
        ? {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Idempotency-Key': randomUUID(),
          }
        : {}),
    },
    body: method === 'POST' ? form : undefined,
  })) as T;
}

/** `fallback` when Stripe has no such thing, such as a customer someone had deleted. */
async function unlessMissing<T>(request: Promise<T>, fallback: T): Promise<T> {
  try {
    return await request;
  } catch (err) {
    if (err instanceof BillingProviderError && err.code === 'resource_missing') return fallback;
    throw err;
  }
}

export interface StripePrice {
  id: string;
  product: string;
  unit_amount: number | null;
  tax_behavior: string | null;
  lookup_key: string | null;
  /** The euro and pound amounts set by hand. */
  currency_options?: Record<
    string,
    { unit_amount: number | null; tax_behavior: string | null } | undefined
  >;
}
export interface CheckoutSession {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  subscription: string | StripeSubscription | null;
  metadata: Record<string, string> | null;
  managed_payments?: { enabled: boolean } | null;
}
export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  /** Set by cancelling, which ends it then. */
  cancel_at?: number | null;
  cancel_at_period_end?: boolean;
  currency: string;
  metadata: Record<string, string> | null;
  /** Seconds. */
  created: number;
  trial_end: number | null;
  /** When it was over. Not when it was asked to end. */
  ended_at?: number | null;
  items: {
    data: {
      price: { id: string; product: string; recurring: { interval: string } | null };
      current_period_start: number;
      current_period_end: number;
    }[];
  };
}
export interface StripeInvoice {
  status: string | null;
  amount_paid: number;
  currency: string;
  payments?: { data: { status: string; payment: { payment_intent?: string | null } }[] };
}

const PRICES_FOR_MS = 60 * 60 * 1000;
let prices: { key: string; at: number; found: StripePrice[] } | null = null;
let portal: { key: string; id: string } | null = null;

export function __resetStripeCacheForTests(): void {
  prices = null;
  portal = null;
}

/** This app's prices, found by the names given to them in Stripe. */
export async function showbookPrices(
  key: string,
  { fresh = false } = {},
): Promise<Map<SubscriptionPeriod, StripePrice>> {
  if (fresh || prices?.key !== key || Date.now() - prices.at > PRICES_FOR_MS) {
    const { data } = await call<{ data: StripePrice[] }>(key, 'GET', '/prices', {
      active: true,
      lookup_keys: { 0: 'showbook_monthly', 1: 'showbook_yearly' },
      expand: { 0: 'data.currency_options' },
    });
    prices = { key, at: Date.now(), found: data };
  }
  return new Map(
    prices.found.map((price) => [
      price.lookup_key === 'showbook_yearly' ? 'yearly' : 'monthly',
      price,
    ]),
  );
}

/**
 * What Stripe charges in this currency, in cents. Null when it isn't set, or when
 * its tax isn't as we show it: on top in dollars, inside in the others.
 */
export function chargedIn(
  price: StripePrice | undefined,
  currency: SubscriptionCurrency,
): number | null {
  if (currency === 'usd') return price?.tax_behavior === 'exclusive' ? price.unit_amount : null;
  const option = price?.currency_options?.[currency];
  return option?.tax_behavior === 'inclusive' ? option.unit_amount : null;
}

export async function createCustomer(
  key: string,
  userId: string,
  email: string | null,
): Promise<string> {
  const customer = await call<{ id: string }>(key, 'POST', '/customers', {
    email: email ?? undefined,
    metadata: mark(userId),
  });
  return customer.id;
}

/** Every subscription of this customer, without those that are over unless asked. */
export async function listSubscriptions(
  key: string,
  customer: string,
  { ended = false } = {},
): Promise<StripeSubscription[]> {
  const { data } = await unlessMissing(
    call<{ data: StripeSubscription[] }>(key, 'GET', '/subscriptions', {
      customer,
      limit: 100,
      status: ended ? 'all' : undefined,
    }),
    { data: [] },
  );
  // Stripe leaves out cancelled ones, but not those whose first payment never came.
  return data.filter((sub) => sub.status !== 'incomplete_expired');
}

export function isRunning(sub: StripeSubscription): boolean {
  return sub.status === 'active' || sub.status === 'trialing';
}

/** One whose very first payment never went through isn't a purchase. */
export function hasBegun(sub: StripeSubscription): boolean {
  return !sub.status.startsWith('incomplete');
}

/**
 * It began, and isn't paid for now: the payment after the trial or a renewal failed.
 * RevenueCat refuses to read such a subscription ("The receipt is not valid") and
 * goes on listing it as it was.
 */
export function isUnpaid(sub: StripeSubscription): boolean {
  return sub.status === 'past_due' || sub.status === 'unpaid' || sub.status === 'paused';
}

/** Null when there is no such subscription. */
export function getSubscription(key: string, id: string): Promise<StripeSubscription | null> {
  return unlessMissing(call(key, 'GET', `/subscriptions/${encodeURIComponent(id)}`), null);
}

/** One price, also one no longer sold. */
export function getPrice(key: string, id: string): Promise<StripePrice> {
  return call(key, 'GET', `/prices/${encodeURIComponent(id)}`, { expand: { 0: 'currency_options' } });
}

/** The country of the billing address, which Checkout saves on the customer. */
export async function billingCountry(key: string, customer: string): Promise<string | null> {
  const found = await unlessMissing(
    call<{ address?: { country: string | null } | null }>(
      key,
      'GET',
      `/customers/${encodeURIComponent(customer)}`,
    ),
    null,
  );
  return found?.address?.country ?? null;
}

/** The newest invoice of a subscription, with how it was paid. */
export async function latestInvoice(
  key: string,
  id: string,
): Promise<{ invoice: StripeInvoice | null; paidIn: string | null }> {
  const sub = await call<{
    latest_invoice: StripeInvoice | null;
    /** The buyer's own money, when Stripe converted the price. */
    presentment_details?: { presentment_currency: string } | null;
  }>(
    key,
    'GET',
    `/subscriptions/${encodeURIComponent(id)}`,
    { expand: { 0: 'latest_invoice.payments' } },
  );
  return { invoice: sub.latest_invoice, paidIn: sub.presentment_details?.presentment_currency ?? null };
}

/** The payment behind an invoice that is paid. */
export function paidWith(invoice: StripeInvoice | null): string | null {
  if (invoice?.status !== 'paid') return null;
  return invoice.payments?.data.find((p) => p.status === 'paid')?.payment.payment_intent ?? null;
}

export interface StripeCharge {
  id: string;
  payment_intent: string | null;
  /** All of it. Part of it only shows in `amount_refunded`. */
  refunded: boolean;
}

/** Null when there is no such charge. */
export function getCharge(key: string, id: string): Promise<StripeCharge | null> {
  return unlessMissing(call(key, 'GET', `/charges/${encodeURIComponent(id)}`), null);
}

export async function listCharges(key: string, customer: string): Promise<StripeCharge[]> {
  const { data } = await unlessMissing(
    call<{ data: StripeCharge[] }>(key, 'GET', '/charges', { customer, limit: 100 }),
    { data: [] },
  );
  return data;
}

/** Why Stripe won't refund. `disputed`: the buyer's bank has the payment and decides. */
export type RefundRefusal = 'refused' | 'disputed';

/**
 * Everything that is left of a payment. Asking twice refunds once. Null when it is
 * on its way back; throws when Stripe may still take it a minute later.
 */
export async function refundPayment(
  key: string,
  paymentIntent: string,
): Promise<RefundRefusal | null> {
  try {
    const refund = await call<{ status: string | null }>(key, 'POST', '/refunds', {
      payment_intent: paymentIntent,
    });
    return refund.status === 'failed' || refund.status === 'canceled' ? 'refused' : null;
  } catch (err) {
    if (!(err instanceof BillingProviderError)) throw err;
    if (err.code === 'charge_already_refunded') return null;
    if (err.code === 'charge_disputed') return 'disputed';
    // 401 and 403 are our key, 409 another run of the same thing.
    if (err.status === 400 || err.status === 402 || err.status === 404) return 'refused';
    throw err;
  }
}

/** Stops it now. Nothing more is charged. */
export async function cancelSubscription(key: string, id: string): Promise<void> {
  await unlessMissing(call(key, 'DELETE', `/subscriptions/${encodeURIComponent(id)}`), null);
}

/** So an old tab can't pay for a second subscription. */
export async function expireOpenSessions(key: string, customer: string): Promise<void> {
  const { data } = await unlessMissing(
    call<{ data: CheckoutSession[] }>(key, 'GET', '/checkout/sessions', {
      customer,
      status: 'open',
      limit: 100,
    }),
    { data: [] },
  );
  for (const session of data) await call(key, 'POST', `/checkout/sessions/${session.id}/expire`);
}

export async function createCheckout(
  key: string,
  input: {
    userId: string;
    customer: string;
    price: string;
    currency: SubscriptionCurrency;
    trialDays: number;
  },
): Promise<string> {
  const metadata = mark(input.userId);
  const session = await call<CheckoutSession>(key, 'POST', '/checkout/sessions', {
    mode: 'subscription',
    managed_payments: { enabled: true },
    line_items: [{ price: input.price, quantity: 1 }],
    // Always, or Stripe picks one of ours by where the buyer seems to be, not the one
    // we showed.
    currency: input.currency,
    customer: input.customer,
    client_reference_id: input.userId,
    // The card is taken before the trial starts.
    payment_method_collection: 'always',
    metadata,
    subscription_data: {
      metadata,
      trial_period_days: input.trialDays > 0 ? input.trialDays : undefined,
    },
    // The Stripe account's own name and icon cover several apps.
    branding_settings: {
      display_name: 'Showbook',
      // Stripe fetches it, so it needs a real address.
      icon: siteUrl().startsWith('https://')
        ? { type: 'url', url: `${siteUrl()}/apple-icon.png` }
        : undefined,
    },
    success_url: `${siteUrl()}/subscribe?session_id={CHECKOUT_SESSION_ID}`,
    // Only the plans' page reads the mark.
    cancel_url: `${siteUrl()}/subscribe?checkout=cancelled`,
  });
  if (!session.url) throw new Error('Stripe made a checkout with no address');
  // Without it we would be the seller, and owe the sales tax.
  if (!session.managed_payments?.enabled) throw new Error('Stripe made a checkout without Managed Payments');
  return session.url;
}

/** With the whole subscription, once there is one. Null when there is no such checkout. */
export function getCheckout(
  key: string,
  id: string,
): Promise<(CheckoutSession & { subscription: StripeSubscription | null }) | null> {
  return unlessMissing(
    call(key, 'GET', `/checkout/sessions/${encodeURIComponent(id)}`, {
      expand: { 0: 'subscription' },
    }),
    null,
  );
}

/** Every id RevenueCat may list this subscription under. */
export function listedAs(sub: StripeSubscription): string[] {
  return sub.items.data.flatMap(({ price }) => [price.id, price.product]);
}

const PORTAL_SETTINGS = {
  metadata: { app: APP },
  name: 'Showbook',
  features: {
    subscription_cancel: { enabled: true, mode: 'at_period_end' },
    payment_method_update: { enabled: true },
    // A failed bill paid from the list leaves the old card on the plan, so the next renewal fails too.
    invoice_history: { enabled: false },
    // Tying the page to one browser breaks payment apps, such as Cash App, that come back in another.
    // So the address works anywhere: never email, log or store it.
    browser_binding: { enabled: false },
  },
};

/** Stripe's page for cancelling, changing the card and paying a failed bill. */
export async function createPortal(
  key: string,
  customer: string,
  returnTo: '/subscribe' | '/preferences/subscription',
): Promise<string> {
  if (portal?.key !== key) {
    const { data } = await call<{ data: { id: string; metadata: Record<string, string> | null }[] }>(
      key,
      'GET',
      '/billing_portal/configurations',
      { active: true, limit: 100 },
    );
    const existing = data.find((config) => config.metadata?.app === APP);
    // Sent again when it exists, so a change here reaches Stripe.
    const { id } = await call<{ id: string }>(
      key,
      'POST',
      `/billing_portal/configurations${existing ? `/${existing.id}` : ''}`,
      PORTAL_SETTINGS,
    );
    portal = { key, id };
  }
  const session = await call<{ url: string }>(key, 'POST', '/billing_portal/sessions', {
    customer,
    configuration: portal.id,
    return_url: `${siteUrl()}${returnTo}?updated=1`,
  });
  return session.url;
}
