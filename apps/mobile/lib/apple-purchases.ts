/**
 * Buying the subscription through Apple, with RevenueCat's library
 * (`apple-purchases-native.ts` loads it). The phone never decides who gets in:
 * after a purchase the server reads it from RevenueCat.
 */

import { describeError } from './telemetry';
import type { SubscriptionCurrency, SubscriptionOffer, SubscriptionPeriod } from '@showbook/shared';
import type {
  CustomerInfo,
  MakePurchaseResult,
  PurchasesConfiguration,
  PurchasesStoreProduct,
} from 'react-native-purchases';

/** The part of RevenueCat's library this uses. */
export interface AppStore {
  isConfigured(): Promise<boolean>;
  configure(configuration: PurchasesConfiguration): void;
  logIn(userId: string): Promise<unknown>;
  getProducts(ids: string[]): Promise<PurchasesStoreProduct[]>;
  checkTrialOrIntroductoryPriceEligibility(
    ids: string[],
  ): Promise<Record<string, { status: number }>>;
  purchaseStoreProduct(product: PurchasesStoreProduct): Promise<MakePurchaseResult>;
  restorePurchases(): Promise<Pick<CustomerInfo, 'activeSubscriptions'>>;
  getStorefront(): Promise<{ countryCode: string } | null>;
}

export interface ApplePlan {
  product: PurchasesStoreProduct;
  /** What this Apple account gets, which can differ from the website's trial. */
  trialDays: number;
  /** The App Store's country, in three letters. Null when it doesn't say. */
  country: string | null;
}
export type ApplePlans = Partial<Record<SubscriptionPeriod, ApplePlan>>;

/** The ids in App Store Connect. */
const PRODUCT_IDS: Record<SubscriptionPeriod, string> = {
  monthly: 'showbook_monthly',
  yearly: 'showbook_yearly',
};
/** RevenueCat's INTRO_ELIGIBILITY_STATUS_ELIGIBLE. */
const ELIGIBLE = 2;
/** RevenueCat's PURCHASE_CANCELLED_ERROR, RECEIPT_ALREADY_IN_USE_ERROR and PAYMENT_PENDING_ERROR. */
const CANCELLED = '1';
const OTHER_ACCOUNT = '7';
const PENDING = '20';

const EU_STORES = new Set(
  (
    'AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ' +
    'ROU SVK SVN ESP SWE'
  ).split(' '),
);

const DAYS_IN: Record<string, number> = { DAY: 1, WEEK: 7, MONTH: 30, YEAR: 365 };

function freeDays(intro: PurchasesStoreProduct['introPrice']): number {
  if (!intro || intro.price !== 0) return 0;
  return (DAYS_IN[intro.periodUnit] ?? 0) * intro.periodNumberOfUnits * intro.cycles;
}

/**
 * Make purchases belong to this Showbook account. There is no signing out of
 * RevenueCat: that makes an anonymous customer, who would then be given the
 * renewals. The next account signs in over this one.
 */
export async function signInToStore(
  store: AppStore,
  apiKey: string,
  userId: string,
): Promise<void> {
  if (await store.isConfigured()) await store.logIn(userId);
  else {
    store.configure({
      apiKey,
      appUserID: userId,
      automaticDeviceIdentifierCollectionEnabled: false,
    });
  }
}

/** What Apple sells here, to this Apple account. */
export async function readPlans(store: AppStore): Promise<ApplePlans> {
  const ids = Object.values(PRODUCT_IDS);
  const [products, eligibility, storefront] = await Promise.all([
    store.getProducts(ids),
    store.checkTrialOrIntroductoryPriceEligibility(ids),
    store.getStorefront().catch(() => null),
  ]);
  const plans: ApplePlans = {};
  for (const period of ['monthly', 'yearly'] as const) {
    const id = PRODUCT_IDS[period];
    const product = products.find((each) => each.identifier === id);
    if (!product) continue;
    // Not promised unless Apple is sure.
    const trialDays = eligibility[id]?.status === ELIGIBLE ? freeDays(product.introPrice) : 0;
    plans[period] = { product, trialDays, country: storefront?.countryCode ?? null };
  }
  if (!plans.monthly && !plans.yearly) throw new Error('The App Store has no subscriptions to sell');
  return plans;
}

/**
 * Which terms apply: the euro and pound ones name VAT and the right to withdraw.
 * The App Store's country decides, not where the phone is. Without it, its money
 * does, and then the server's word for where the phone is.
 */
function termsFor({ product, country }: ApplePlan, here: SubscriptionCurrency): SubscriptionCurrency {
  if (country) return country === 'GBR' ? 'gbp' : EU_STORES.has(country) ? 'eur' : 'usd';
  const local = { EUR: 'eur', GBP: 'gbp', USD: 'usd' } as const;
  return local[product.currencyCode as keyof typeof local] ?? here;
}

/** The offer to show for one of Apple's plans, in Apple's own price. */
export function appleOffer(offer: SubscriptionOffer, plan: ApplePlan): SubscriptionOffer {
  const { price, priceString } = plan.product;
  return {
    currency: termsFor(plan, offer.currency),
    monthly: price,
    yearly: price,
    storePrice: priceString,
    trialDays: plan.trialDays,
  };
}

/** `pending` waits for someone else, such as a parent. Throws otherwise. */
export async function buy(store: AppStore, plan: ApplePlan): Promise<'bought' | 'pending'> {
  try {
    await store.purchaseStoreProduct(plan.product);
    return 'bought';
  } catch (err) {
    if (purchaseErrorCode(err) === PENDING) return 'pending';
    throw err;
  }
}

/** Apple's sheet was closed. Apple can also say this when nobody closed it. */
export function isCancelled(err: unknown): boolean {
  return purchaseErrorCode(err) === CANCELLED;
}

/** The Apple account's subscription was bought for another Showbook account. */
export function isOtherAccounts(err: unknown): boolean {
  return purchaseErrorCode(err) === OTHER_ACCOUNT;
}

/** Gives back what this Apple account bought. True when one of ours is running. */
export async function restore(store: AppStore): Promise<boolean> {
  const { activeSubscriptions } = await store.restorePurchases();
  return activeSubscriptions.some((id) => Object.values(PRODUCT_IDS).includes(id));
}

/** RevenueCat's error number, for the log. */
export function purchaseErrorCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' || typeof code === 'number' ? String(code) : null;
}

/** What went wrong in RevenueCat's words and, where it passes them on, Apple's. */
export function purchaseErrorText(err: unknown): string {
  type Details = { readableErrorCode?: unknown; underlyingErrorMessage?: unknown };
  const error = err as (Details & { userInfo?: Details | null }) | null | undefined;
  const parts = [
    describeError(err),
    error?.userInfo?.readableErrorCode ?? error?.readableErrorCode,
    error?.underlyingErrorMessage || error?.userInfo?.underlyingErrorMessage,
  ];
  return parts.filter((part) => typeof part === 'string' && part).join(' | ').slice(0, 1_000) || 'Unknown error';
}

/** RevenueCat can list a purchase a moment late, so ask again before saying so. */
export async function waitUntilOpen(
  refresh: () => Promise<{ open: boolean }>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<boolean> {
  for (const ms of [0, 2_000, 5_000]) {
    if (ms) await sleep(ms);
    const { open } = await refresh().catch(() => ({ open: false }));
    if (open) return true;
  }
  return false;
}
