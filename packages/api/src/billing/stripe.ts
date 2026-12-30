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
import type { SubscriptionPeriod } from '@showbook/shared';
import { BillingProviderError, requestJson } from './http';

const API = 'https://api.stripe.com/v1';
/** Pinned. `browser_binding` on the billing page needs this one or later. */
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
  lookup_key: string | null;
}
export interface CheckoutSession {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  subscription: string | StripeSubscription | null;
  metadata: Record<string, string> | null;
}
export interface StripeSubscription {
  id: string;
  status: string;
  /** Seconds. */
  created: number;
  items: { data: { price: { id: string; product: string } }[] };
}

const PRICES_FOR_MS = 60 * 60 * 1000;
let prices: { key: string; at: number; found: StripePrice[] } | null = null;
let portal: { key: string; id: string } | null = null;

export function __resetStripeCacheForTests(): void {
  prices = null;
  portal = null;
}

/** This app's prices, found by the names given to them in Stripe. */
export async function showbookPrices(key: string): Promise<Map<SubscriptionPeriod, StripePrice>> {
  if (prices?.key !== key || Date.now() - prices.at > PRICES_FOR_MS) {
    const { data } = await call<{ data: StripePrice[] }>(key, 'GET', '/prices', {
      active: true,
      lookup_keys: { 0: 'showbook_monthly', 1: 'showbook_yearly' },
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

/** Every subscription of this customer that isn't over. */
export async function listSubscriptions(key: string, customer: string): Promise<StripeSubscription[]> {
  const { data } = await unlessMissing(
    call<{ data: StripeSubscription[] }>(key, 'GET', '/subscriptions', { customer, limit: 100 }),
    { data: [] },
  );
  // Stripe leaves out cancelled ones, but not those whose first payment never came.
  return data.filter((sub) => sub.status !== 'incomplete_expired');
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
    trialDays: number;
  },
): Promise<string> {
  const metadata = mark(input.userId);
  const session = await call<CheckoutSession>(key, 'POST', '/checkout/sessions', {
    mode: 'subscription',
    managed_payments: { enabled: true },
    line_items: [{ price: input.price, quantity: 1 }],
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
    cancel_url: `${siteUrl()}/subscribe`,
  });
  if (!session.url) throw new Error('Stripe made a checkout with no address');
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
    invoice_history: { enabled: true },
    // The address only works in the browser that opened it.
    browser_binding: { enabled: true },
  },
};

/** Stripe's page for cancelling, changing the card and past invoices. */
export async function createPortal(
  key: string,
  customer: string,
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
    return_url: `${siteUrl()}/preferences/subscription?updated=1`,
  });
  return session.url;
}
