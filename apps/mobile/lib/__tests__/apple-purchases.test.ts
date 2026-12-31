import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SubscriptionOffer } from '@showbook/shared';
import type { PurchasesStoreProduct } from 'react-native-purchases';
import {
  appleOffer,
  buy,
  purchaseErrorCode,
  purchaseErrorText,
  isCancelled,
  isOtherAccounts,
  readPlans,
  restore,
  signInToStore,
  waitUntilOpen,
  type AppStore,
} from '../apple-purchases';

const TWO_WEEKS = { price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 2, cycles: 1 };
const product = (identifier: string, over: object = {}) =>
  ({
    identifier,
    price: 2.99,
    priceString: '$2.99',
    currencyCode: 'USD',
    introPrice: TWO_WEEKS,
    ...over,
  }) as PurchasesStoreProduct;

function fakeStore(over: Partial<AppStore> = {}) {
  const calls: unknown[] = [];
  const store: AppStore = {
    isConfigured: async () => false,
    configure: (configuration) => void calls.push(['configure', configuration]),
    logIn: async (id) => calls.push(['logIn', id]),
    getProducts: async () => [product('showbook_monthly'), product('showbook_yearly')],
    checkTrialOrIntroductoryPriceEligibility: async () => ({
      showbook_monthly: { status: 2 },
      showbook_yearly: { status: 0 },
    }),
    purchaseStoreProduct: async () => ({}) as never,
    restorePurchases: async () => ({ activeSubscriptions: [] }),
    getStorefront: async () => ({ countryCode: 'USA' }),
    ...over,
  };
  return { store, calls };
}

describe('signing in', () => {
  it('starts with the Showbook account, so there is never an anonymous customer', async () => {
    const { store, calls } = fakeStore();
    await signInToStore(store, 'appl_1', 'user-1');
    assert.deepEqual(calls, [
      [
        'configure',
        { apiKey: 'appl_1', appUserID: 'user-1', automaticDeviceIdentifierCollectionEnabled: false },
      ],
    ]);
  });

  it('switches to the next account on the same phone', async () => {
    const { store, calls } = fakeStore({ isConfigured: async () => true });
    await signInToStore(store, 'appl_1', 'user-2');
    assert.deepEqual(calls, [['logIn', 'user-2']]);
  });
});

describe('what Apple sells', () => {
  it('promises a trial only when Apple is sure this account gets one', async () => {
    const plans = await readPlans(fakeStore().store);
    assert.equal(plans.monthly?.trialDays, 14);
    assert.equal(plans.yearly?.trialDays, 0);
  });

  it('does not call a discount a trial', async () => {
    const { store } = fakeStore({
      getProducts: async () => [
        product('showbook_monthly', { introPrice: { ...TWO_WEEKS, price: 0.99 } }),
      ],
    });
    const plans = await readPlans(store);
    assert.equal(plans.monthly?.trialDays, 0);
    assert.equal(plans.yearly, undefined);
  });

  it('still sells when the App Store does not say its country', async () => {
    const { store } = fakeStore({ getStorefront: () => Promise.reject(new Error('no')) });
    assert.equal((await readPlans(store)).monthly?.country, null);
    assert.equal((await readPlans(fakeStore().store)).monthly?.country, 'USA');
  });

  it('fails when nothing of ours is for sale', async () => {
    const { store } = fakeStore({ getProducts: async () => [product('vpt_monthly')] });
    await assert.rejects(readPlans(store), /no subscriptions/);
  });

  it("shows the App Store's price, and the EU and UK terms by its country", () => {
    const offer: SubscriptionOffer = { currency: 'eur', monthly: 3.49, yearly: 29.99, trialDays: 14 };
    const shown = (currencyCode: string, priceString: string, country: string | null) =>
      appleOffer(offer, {
        product: product('showbook_monthly', { currencyCode, priceString }),
        trialDays: 0,
        country,
      });
    assert.equal(shown('SEK', '39 kr', 'SWE').storePrice, '39 kr');
    assert.equal(shown('SEK', '39 kr', 'SWE').trialDays, 0);
    // The phone is in the EU by the server's word; the App Store's country wins.
    assert.equal(shown('SEK', '39 kr', 'SWE').currency, 'eur');
    assert.equal(shown('GBP', '£2.99', 'GBR').currency, 'gbp');
    assert.equal(shown('NOK', '39 kr', 'NOR').currency, 'usd');
    // Without it, the money, then the phone.
    assert.equal(shown('USD', '$2.99', null).currency, 'usd');
    assert.equal(shown('SEK', '39 kr', null).currency, 'eur');
  });
});

describe('buying', () => {
  const plan = { product: product('showbook_monthly'), trialDays: 14, country: null };
  const failingWith = (err: unknown) =>
    fakeStore({ purchaseStoreProduct: () => Promise.reject(err) }).store;

  it('tells a closed sheet and a parent’s approval from a failure', async () => {
    assert.equal(await buy(fakeStore().store, plan), 'bought');
    await assert.rejects(buy(failingWith({ code: '1' }), plan), isCancelled);
    assert.equal(isCancelled({ code: '7' }), false);
    assert.equal(await buy(failingWith({ code: '20' }), plan), 'pending');
    await assert.rejects(buy(failingWith(new Error('no network')), plan), /no network/);
  });

  it("tells our running subscription from another app's when restoring", async () => {
    const having = (...activeSubscriptions: string[]) =>
      fakeStore({ restorePurchases: async () => ({ activeSubscriptions }) }).store;
    assert.equal(await restore(having('showbook_yearly')), true);
    assert.equal(await restore(having('vpt_monthly')), false);
    assert.equal(isOtherAccounts({ code: '7' }), true);
    assert.equal(isOtherAccounts({ code: '1' }), false);
  });

  it('names the error for the log', () => {
    assert.equal(purchaseErrorCode({ code: 10 }), '10');
    assert.equal(purchaseErrorCode(new Error('x')), null);
    assert.equal(purchaseErrorCode(undefined), null);
    const err = Object.assign(new Error('Purchase was cancelled.'), {
      code: '1',
      userInfo: { readableErrorCode: 'PURCHASE_CANCELLED', underlyingErrorMessage: 'SKErrorDomain 2' },
    });
    assert.equal(
      purchaseErrorText(err),
      'Purchase was cancelled. | PURCHASE_CANCELLED | SKErrorDomain 2',
    );
    assert.equal(purchaseErrorText(new Error('no network')), 'no network');
    assert.equal(purchaseErrorText(undefined), 'Unknown error');
  });

  it('asks the server a few times, through an outage, before giving up', async () => {
    const slept: number[] = [];
    const sleep = async (ms: number) => void slept.push(ms);
    const answers = [new Error('down'), { open: false }, { open: true }];
    let asked = 0;
    const refresh = async () => {
      const answer = answers[asked++]!;
      if (answer instanceof Error) throw answer;
      return answer;
    };
    assert.equal(await waitUntilOpen(refresh, sleep), true);
    assert.deepEqual(slept, [2_000, 5_000]);
    assert.equal(await waitUntilOpen(async () => ({ open: false }), sleep), false);
  });
});
