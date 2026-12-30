/** Where the website sells, in which money, and who can withdraw from a purchase. */

import type { SubscriptionCurrency } from '@showbook/shared';

/**
 * By two-letter country. Every EU country needs a price in its own money: otherwise
 * Stripe converts one of ours, at its own rate. The last seven in euros are EU
 * territories with their own code. Other countries wait for a price with their tax in
 * it and a look at their consumer law.
 */
const SOLD_IN: Record<SubscriptionCurrency, string> = {
  usd: 'US',
  gbp: 'GB',
  eur:
    'AT BE BG HR CY EE FI FR DE GR IE IT LV LT LU MT NL PT SK SI ES ' +
    'GF GP MF MQ RE YT AX',
  czk: 'CZ',
  dkk: 'DK',
  huf: 'HU',
  pln: 'PL',
  ron: 'RO',
  sek: 'SE',
};
/**
 * The rest is only for test payments: the launch is in the US alone, and the EU and
 * UK come later (docs/GUARDRAILS.md, "Before the EU and UK can pay for real").
 */
const SOLD_FOR_REAL = ['US'];

const CURRENCY = new Map(
  Object.entries(SOLD_IN).flatMap(([currency, countries]) =>
    countries.split(' ').map((country) => [country, currency as SubscriptionCurrency] as const),
  ),
);

/**
 * What a visitor pays in, or null where the website doesn't sell. Cloudflare
 * names a country (`XX` or `T1` when it can't tell). None at all is a developer's
 * machine, which counts as the US; on a server it means the header is off.
 */
export function saleCurrency(
  country: string | null | undefined,
  { test }: { test: boolean },
): SubscriptionCurrency | null {
  if (!country) return process.env.NODE_ENV === 'production' ? null : 'usd';
  if (!test && !SOLD_FOR_REAL.includes(country)) return null;
  return CURRENCY.get(country) ?? null;
}

/** Whether UK law covers a sale, told apart as in `canWithdraw`. */
export function isUkPurchase(billedIn: string | null, currency: string, { test }: { test: boolean }): boolean {
  if (!test && !SOLD_FOR_REAL.includes('GB')) return false;
  return billedIn === 'GB' || currency === 'gbp';
}

/**
 * The EU and UK give a buyer 14 days to withdraw. Paying in their money counts
 * too: that buyer was told so, whatever address the card has. Not offered for real
 * while the website sells in neither, so live mode never refunds anything by itself.
 */
export function canWithdraw(billedIn: string | null, currency: string, { test }: { test: boolean }): boolean {
  if (!test && SOLD_FOR_REAL.every((country) => CURRENCY.get(country) === 'usd')) return false;
  const local = billedIn ? CURRENCY.get(billedIn) : undefined;
  return [local, currency].some((each) => each !== undefined && each !== 'usd');
}
