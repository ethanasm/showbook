/** Who gets which prices, and who can withdraw from a purchase. */

import type { SubscriptionCurrency } from '@showbook/shared';

const EU = new Set(
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '),
);

/**
 * By two-letter country. EU countries with their own money pay in euros too:
 * otherwise Stripe converts the dollar price and adds VAT on top of it.
 */
export function currencyFor(country: string | null | undefined): SubscriptionCurrency {
  if (country === 'GB') return 'gbp';
  return country && EU.has(country) ? 'eur' : 'usd';
}

/** The EU and UK give a buyer 14 days to withdraw. */
export function canWithdrawIn(country: string | null | undefined): boolean {
  return currencyFor(country) !== 'usd';
}
