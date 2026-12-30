/**
 * Buying the subscription through Apple, with RevenueCat's library
 * (`apple-purchases-native.ts` loads it). The phone never decides who gets in:
 * after a purchase the server reads it from RevenueCat.
 */

import type { SubscriptionOffer, SubscriptionPeriod } from '@showbook/shared';
import type {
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
  restorePurchases(): Promise<unknown>;
}

export interface ApplePlan {
  product: PurchasesStoreProduct;
  /** What this Apple account gets, which can differ from the website's trial. */
  trialDays: number;
}
export type ApplePlans = Partial<Record<SubscriptionPeriod, ApplePlan>>;

/** The ids in App Store Connect. */
const PRODUCT_IDS: Record<SubscriptionPeriod, string> = {
  monthly: 'showbook_monthly',
  yearly: 'showbook_yearly',
};
/** RevenueCat's INTRO_ELIGIBILITY_STATUS_ELIGIBLE. */
const ELIGIBLE = 2;
/** RevenueCat's PURCHASE_CANCELLED_ERROR and PAYMENT_PENDING_ERROR. */
const CANCELLED = '1';
const PENDING = '20';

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
  const [products, eligibility] = await Promise.all([
    store.getProducts(ids),
    store.checkTrialOrIntroductoryPriceEligibility(ids),
  ]);
  const plans: ApplePlans = {};
  for (const period of ['monthly', 'yearly'] as const) {
    const id = PRODUCT_IDS[period];
    const product = products.find((each) => each.identifier === id);
    if (!product) continue;
    // Not promised unless Apple is sure.
    const trialDays = eligibility[id]?.status === ELIGIBLE ? freeDays(product.introPrice) : 0;
    plans[period] = { product, trialDays };
  }
  if (!plans.monthly && !plans.yearly) throw new Error('The App Store has no subscriptions to sell');
  return plans;
}

/** The offer to show for one of Apple's plans, in Apple's own price. */
export function appleOffer(offer: SubscriptionOffer, plan: ApplePlan): SubscriptionOffer {
  const { price, priceString, currencyCode } = plan.product;
  // It decides whether the terms name VAT and the right to withdraw. The App Store's
  // country counts, not where the phone is, unless its money says neither: Sweden's
  // charges in kronor.
  const local = { EUR: 'eur', GBP: 'gbp', USD: 'usd' } as const;
  return {
    currency: local[currencyCode as keyof typeof local] ?? offer.currency,
    monthly: price,
    yearly: price,
    storePrice: priceString,
    trialDays: plan.trialDays,
  };
}

/** `pending` waits for someone else, such as a parent. Throws when Apple refuses. */
export async function buy(
  store: AppStore,
  plan: ApplePlan,
): Promise<'bought' | 'cancelled' | 'pending'> {
  try {
    await store.purchaseStoreProduct(plan.product);
    return 'bought';
  } catch (err) {
    const code = purchaseErrorCode(err);
    if (code === CANCELLED) return 'cancelled';
    if (code === PENDING) return 'pending';
    throw err;
  }
}

/** RevenueCat's error number, for the log. */
export function purchaseErrorCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' || typeof code === 'number' ? String(code) : null;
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
