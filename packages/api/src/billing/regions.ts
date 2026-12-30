/** Where the website sells, in which money, and who can withdraw from a purchase. */

import type { SubscriptionCurrency } from '@showbook/shared';

/**
 * By two-letter country. EU countries with their own money pay in euros too:
 * otherwise Stripe converts the dollar price and adds VAT on top of it. The last
 * seven are EU territories with their own code. Other countries wait for a price
 * with their tax in it and a look at their consumer law.
 */
const SOLD_IN: Record<SubscriptionCurrency, string> = {
  usd: 'US',
  gbp: 'GB',
  eur:
    'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE ' +
    'GF GP MF MQ RE YT AX',
};
/**
 * Priced, but only for test payments: UK law wants notices that nothing sends yet
 * (docs/GUARDRAILS.md, "Before the UK can pay for real"). Empty this once it does.
 */
const TEST_ONLY = ['GB'];
/**
 * Sold in euros, but with money of their own. Stripe's page starts with the price
 * converted to it and offers euros beside it. Managed Payments doesn't let us switch
 * that off (tried 2026-12-30).
 */
const CONVERTED = ['CZ', 'DK', 'HU', 'PL', 'RO', 'SE'];

export function isConverted(country: string | null | undefined): boolean {
  return CONVERTED.includes(country ?? '');
}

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
  if (!test && TEST_ONLY.includes(country)) return null;
  return CURRENCY.get(country) ?? null;
}

/**
 * The EU and UK give a buyer 14 days to withdraw. Paying in their money counts
 * too: that buyer was told so, whatever address the card has.
 */
export function canWithdraw(billedIn: string | null, currency: string): boolean {
  const local = billedIn ? CURRENCY.get(billedIn) : undefined;
  return [local, currency].some((each) => each === 'eur' || each === 'gbp');
}
