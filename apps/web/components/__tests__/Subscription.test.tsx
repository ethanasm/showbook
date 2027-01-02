import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import type { PassShow, PassTicket, PlanStatus, SubscriptionStatus } from '@showbook/shared';

const fresh: SubscriptionStatus = {
  state: 'none',
  stores: [],
  sandbox: false,
  testMode: true,
  pretend: false,
  webCheckout: false,
  soldOnWeb: true,
  appStoreKey: null,
  period: null,
  endsAt: null,
  email: 'fan@test.local',
  offer: { currency: 'usd', monthly: 2.99, yearly: 24.99, trialDays: 14 },
};
const active: SubscriptionStatus = {
  ...fresh,
  state: 'active',
  stores: ['app_store'],
  sandbox: true,
  pretend: true,
  period: 'monthly',
  endsAt: '2027-01-30T12:00:00.000Z',
};

interface Follow { id: string; name: string; active: boolean }
interface FollowList { artists: Follow[]; venues: Follow[]; limits: { artists: number; venues: number } | null }

const plan: PlanStatus = { tier: 'free', passAvailable: true, pass: null, passEmails: 0, emailImport: true, subscription: fresh, stores: [], webRefunded: false, followsOver: 0 };
const wilco: PassShow = {
  id: 'wilco',
  title: 'Wilco',
  day: 'Sat, Feb 20, 2027',
  start: '7 PM PT',
  seat: null,
  place: 'Fox Theater · Oakland',
  setlist: true,
  lookalike: false,
  typed: false,
  note: null,
  until: 'Sat, Feb 20, 2027 · 7 PM PT',
  ticketed: false,
};
const play: PassShow = { ...wilco, id: 'play', title: 'The Play', setlist: false };

const state: {
  status: SubscriptionStatus | null;
  plan: PlanStatus | null;
  /** How often the plan was asked for. */
  planAsked: number;
  shows: PassShow[];
  calls: unknown[];
  went: string[];
  showsFailed?: boolean;
  ticket?: PassTicket | null;
  /** Whether looking for a purchase finds one. */
  found?: boolean;
  follows?: FollowList;
  claimError?: { message: string; data?: { code: string } };
  error?: { message: string; data?: { code: string } };
  withdrawal: { until: string; refund: { amount: number; currency: string } | null } | null;
  withdrawn?: { refund: { amount: number; currency: string } | null; open: boolean; finished: boolean };
} = {
  withdrawal: null,
  status: fresh,
  plan: null,
  planAsked: 0,
  shows: [wilco, play],
  calls: [],
  went: [],
};
const mutation = (name: string) => ({
  useMutation: (opts: { onSuccess?: (data: { url: string; open: boolean }) => void; onSettled?: () => void }) => ({
    isPending: false,
    isSuccess: false,
    variables: (state.calls as [string, unknown][]).filter(([called]) => called === name).at(-1)?.[1],
    error: (name === 'checkout' ? state.error : name === 'claim' ? state.claimError : null) ?? null,
    mutate: (input: unknown) => {
      state.calls.push([name, input]);
      opts.onSuccess?.({ url: '#stripe', open: state.found === true });
      opts.onSettled?.();
    },
  }),
});
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        invalidate: async () => {},
        subscription: { status: { invalidate: async () => {} } },
        setlistIntel: {
          predictedSetlist: { invalidate: async () => {} },
          predictedFestivalSetlists: { invalidate: async () => {} },
        },
        pass: { status: { invalidate: async () => {} }, shows: { invalidate: async () => {} }, invalidate: async () => {} },
        shows: { invalidate: async () => {} },
      }),
      pass: {
        status: {
          useQuery: (_: undefined, { enabled }: { enabled: boolean }) => {
            if (enabled) state.planAsked += 1;
            return { data: enabled ? state.plan : undefined };
          },
        },
        shows: {
          useQuery: (_: undefined, { enabled }: { enabled: boolean }) => ({
            data: enabled && !state.showsFailed ? state.shows : undefined,
            error: state.showsFailed ? { message: 'down' } : null,
            refetch: async () => state.calls.push(['again']),
          }),
        },
        ticket: { useQuery: () => ({ data: state.ticket, error: null }) },
        confirmStart: mutation('confirm'),
        claim: mutation('claim'),
      },
      follows: { list: { useQuery: () => ({ data: state.follows, error: null }) }, setActive: mutation('active') },
      subscription: {
        status: { useQuery: () => ({ data: state.status }) },
        testSubscribe: mutation('subscribe'),
        testEvent: mutation('event'),
        checkout: mutation('checkout'),
        manage: mutation('manage'),
        refresh: mutation('refresh'),
        withdrawal: {
          useQuery: (_: undefined, { enabled }: { enabled: boolean }) => ({
            data: enabled ? state.withdrawal : undefined,
          }),
        },
        withdraw: {
          useMutation: (opts: { onSuccess: () => void }) => ({
            isPending: false,
            error: state.error ?? null,
            data: state.withdrawn,
            mutate: () => {
              state.calls.push(['withdraw']);
              opts.onSuccess();
            },
          }),
        },
      },
    },
  },
});
mock.module('next/navigation', {
  namedExports: {
    useRouter: () => ({
      replace: (to: string) => state.went.push(to),
      push: (to: string) => state.went.push(to),
      refresh: () => state.went.push('refresh'),
    }),
  },
});
mock.module('@/components/preferences/DeleteModals', {
  namedExports: {
    DeleteAccountModal: ({ userEmail }: { userEmail: string }) => <p>Delete {userEmail}?</p>,
    DeleteAllShowsModal: () => <p>Delete the shows?</p>,
  },
});

let SubscriptionView: typeof import('../SubscriptionView').SubscriptionView;
let SubscriptionReview: typeof import('../SubscriptionReview').SubscriptionReview;
let ShowPass: typeof import('../ShowPass').ShowPass;
let ShowPassCard: typeof import('../ShowPassCard').ShowPassCard;
let ActiveFollows: typeof import('../ActiveFollows').ActiveFollows;
let ConfirmingPurchase: typeof import('../PlanSubscription').ConfirmingPurchase;
let RestorePurchases: typeof import('../PlanSubscription').RestorePurchases;
let ThanksForSubscribing: typeof import('../ThanksForSubscribing').ThanksForSubscribing;
before(async () => {
  ({ ThanksForSubscribing } = await import('../ThanksForSubscribing'));
  ({ SubscriptionView } = await import('../SubscriptionView'));
  ({ SubscriptionReview } = await import('../SubscriptionReview'));
  ({ ShowPass } = await import('../ShowPass'));
  ({ ShowPassCard } = await import('../ShowPassCard'));
  ({ ActiveFollows } = await import('../ActiveFollows'));
  ({ ConfirmingPurchase, RestorePurchases } = await import('../PlanSubscription'));
});
beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  state.status = fresh;
  state.plan = null;
  state.claimError = undefined;
  state.showsFailed = false;
  state.ticket = undefined;
  state.planAsked = 0;
  state.shows = [wilco, play];
  state.calls = [];
  state.went = [];
  state.error = undefined;
  state.withdrawal = null;
  state.withdrawn = undefined;
  state.found = false;
  state.follows = undefined;
});

describe('the subscribe page', () => {
  it('speaks of a test only in test mode', () => {
    state.status = { ...fresh, webCheckout: true };
    assert.ok(render(<SubscriptionView paywall />).getByText(/nothing is charged/));
    cleanup();
    state.status = { ...fresh, webCheckout: true, testMode: false };
    assert.equal(render(<SubscriptionView paywall />).queryByText(/nothing is charged|test card/), null);
  });

  it('says what will be charged and when, for the price picked', () => {
    const { getByText, getByLabelText, getByTestId } = render(<SubscriptionView paywall />);
    const terms = () => getByTestId('subscription-terms').textContent ?? '';
    assert.match(terms(), /Free for 14 days\. Then \$2\.99 a month plus tax/);
    assert.ok(getByText('fan@test.local'));
    assert.equal(getByText('terms').getAttribute('href'), '/terms');
    assert.equal(getByText('privacy policy').getAttribute('href'), '/privacy');
    fireEvent.click(getByLabelText('$24.99 a year'));
    assert.match(terms(), /\$24\.99 a year/);
    fireEvent.click(getByText('Start free trial, then $24.99 a year'));
    assert.deepEqual(state.calls, [['subscribe', { period: 'yearly', store: 'stripe' }]]);
    assert.deepEqual(state.went, []);
  });

  it('shows no price where the website does not sell', () => {
    state.status = { ...fresh, soldOnWeb: false };
    const { getByText, queryByText } = render(<SubscriptionView paywall />);
    assert.ok(getByText('Not sold on our website in your country yet.'));
    assert.equal(queryByText(/a month/), null);
    assert.ok(getByText('Delete account…'));
  });

  it('lets go once the account is open, wherever that happened', () => {
    const { container, rerender } = render(<SubscriptionView paywall />);
    state.status = active;
    rerender(<SubscriptionView paywall />);
    assert.deepEqual(state.went, ['/home']);
    assert.equal(container.innerHTML, '');
  });

  it('lets go when the subscription is switched off', () => {
    state.status = null;
    render(<SubscriptionView paywall />);
    assert.deepEqual(state.went, ['/home']);
  });

  it('keeps the ways out', () => {
    const { getByText } = render(<SubscriptionView paywall />);
    assert.ok(getByText('Sign out'));
    assert.equal(getByText('Download your data').getAttribute('href'), '/api/account/export');
    fireEvent.click(getByText('Delete account…'));
    assert.ok(getByText('Delete fan@test.local?'));
    fireEvent.click(getByText('Delete all shows…'));
    assert.ok(getByText('Delete the shows?'));
  });

  it('leaves out a yearly price and a trial that are not offered', () => {
    state.status = {
      ...fresh,
      state: 'ended',
      offer: { ...fresh.offer, yearly: null, trialDays: 0 },
    };
    const { getByRole, queryByText, getByTestId } = render(<SubscriptionView paywall />);
    assert.equal(queryByText(/a year/), null);
    assert.match(getByTestId('subscription-notice').textContent ?? '', /still here/);
    assert.ok(getByRole('button', { name: 'Subscribe and pay $2.99 a month' }));
  });
});

describe('paying with Stripe', () => {
  it("goes to Stripe's page, and names it for the bank statement", () => {
    state.status = { ...fresh, webCheckout: true };
    const { getByText } = render(<SubscriptionView paywall />);
    assert.ok(getByText(/Your statement will show LINK\.COM/));
    fireEvent.click(getByText('Start free trial, then $2.99 a month'));
    assert.deepEqual(state.calls, [['checkout', { period: 'monthly' }]]);
  });

  it('says when the page could not be opened, without the inner reason', () => {
    state.status = { ...fresh, webCheckout: true };
    state.error = { message: 'stripe answered 500', data: { code: 'INTERNAL_SERVER_ERROR' } };
    const { getByRole, rerender } = render(<SubscriptionView paywall />);
    assert.match(getByRole('alert').textContent ?? '', /Nothing was charged/);
    state.error = { message: 'You already have a subscription.', data: { code: 'CONFLICT' } };
    rerender(<SubscriptionView paywall />);
    assert.match(getByRole('alert').textContent ?? '', /already have/);
  });

  it('never offers to pay twice while a payment is being recorded, and asks again', (t) => {
    t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
    state.status = { ...fresh, webCheckout: true };
    const { getByText, queryByText } = render(<SubscriptionView paywall confirming />);
    assert.ok(getByText('Payment received'));
    assert.ok(getByText(/no need to pay again/));
    act(() => t.mock.timers.tick(121_000));
    assert.ok(state.went.length >= 8 && state.went.every((to) => to === 'refresh'));
    assert.ok(getByText(/taking longer than usual/));
    assert.equal(queryByText(/^Start free trial/), null);
  });

  it('sends a subscriber there to cancel or fix the card, with no test buttons', () => {
    state.status = { ...active, stores: ['stripe'], pretend: false, webCheckout: true };
    const { getByText, queryByText, rerender } = render(<SubscriptionView />);
    fireEvent.click(getByText('Manage subscription'));
    assert.deepEqual(state.calls, [['manage', undefined]]);
    assert.equal(queryByText('You cancel'), null);
    assert.equal(queryByText(/Pay and save/), null);
    // Apple's payment failed, and Stripe has nothing to pay.
    state.status = { ...state.status, state: 'payment_problem', stores: ['app_store', 'stripe'] };
    rerender(<SubscriptionView />);
    assert.ok(getByText('Manage subscription'));
    assert.equal(queryByText(/Pay and save/), null);
  });

  it('asks for the card of a failed payment, not for a second subscription', () => {
    state.status = { ...active, state: 'unpaid', stores: ['stripe'], pretend: false, webCheckout: true };
    const { getByText, queryByText, rerender } = render(<SubscriptionView paywall />);
    assert.ok(getByText('Payment failed'));
    assert.ok(getByText(/Pay failed amount.*Pay and save/));
    assert.equal(queryByText(/^(Start free trial|Subscribe and pay)/), null);
    fireEvent.click(getByText('Update payment method'));
    assert.deepEqual(state.calls, [['manage', undefined]]);
    state.status = { ...state.status, stores: ['app_store'] };
    rerender(<SubscriptionView paywall />);
    assert.ok(getByText('Manage subscription with Apple'));
    assert.equal(queryByText('Update payment method'), null);
  });

  it("links to Apple's page for one bought on the iPhone, and not for a pretend one", () => {
    state.status = { ...active, pretend: false, webCheckout: true };
    const { getByText, queryByText, rerender } = render(<SubscriptionView />);
    const link = getByText('Manage subscription with Apple');
    assert.equal(link.getAttribute('href'), 'https://apps.apple.com/account/subscriptions');
    state.status = active;
    rerender(<SubscriptionView />);
    assert.equal(queryByText('Manage subscription with Apple'), null);
  });
});

describe('withdrawing', () => {
  const paying: SubscriptionStatus = { ...active, stores: ['stripe'], pretend: false, webCheckout: true };

  it('is offered only while it is possible', () => {
    state.status = paying;
    const { queryByText, rerender } = render(<SubscriptionView />);
    assert.equal(queryByText('Withdraw from contract here'), null);
    state.withdrawal = { until: '2027-01-27T12:00:00.000Z', refund: null };
    rerender(<SubscriptionView />);
    assert.ok(queryByText('Withdraw from contract here'));
    // Apple handles its own.
    state.status = { ...paying, stores: ['app_store'] };
    rerender(<SubscriptionView />);
    assert.equal(queryByText('Withdraw from contract here'), null);
  });

  it('asks once more, saying what comes back, then confirms it', () => {
    state.status = paying;
    state.withdrawal = { until: '2027-01-27T12:00:00.000Z', refund: { amount: 3.49, currency: 'eur' } };
    const { getByText, queryByText, rerender } = render(<SubscriptionView />);
    fireEvent.click(getByText('Withdraw from contract here'));
    assert.ok(getByText(/back in full: €3\.49/));
    assert.ok(getByText(/until Jan 27, 2027/));
    assert.deepEqual(state.calls, []);
    fireEvent.click(getByText('Keep my subscription'));
    assert.equal(queryByText('Confirm withdrawal'), null);
    fireEvent.click(getByText('Withdraw from contract here'));
    fireEvent.click(getByText('Confirm withdrawal'));
    assert.deepEqual(state.calls, [['withdraw']]);

    state.status = { ...fresh, state: 'ended', webCheckout: true };
    state.withdrawn = { refund: { amount: 3.49, currency: 'eur' }, open: false, finished: true };
    rerender(<SubscriptionView />);
    assert.ok(getByText('You withdrew from the contract'));
    assert.ok(getByText(/€3\.49 is on its way back .* fan@test\.local/));
    // Still running here, but the server has it and will finish.
    state.status = paying;
    state.withdrawn = { refund: null, open: false, finished: false };
    rerender(<SubscriptionView />);
    assert.ok(getByText(/taking longer than usual.*fan@test\.local/));
    state.withdrawn = { refund: null, open: true, finished: true };
    rerender(<SubscriptionView />);
    assert.ok(getByText(/If it still does, we'll refund it/));
    assert.equal(queryByText('Withdraw from contract here'), null);
    assert.equal(queryByText('Confirm withdrawal'), null);
    assert.equal(queryByText(/^Subscribe and pay|^Start free/), null);
  });

  it('says when it did not go through', () => {
    state.status = paying;
    state.withdrawal = { until: '2027-01-27T12:00:00.000Z', refund: null };
    state.error = { message: 'stripe answered 500' };
    const { getByText } = render(<SubscriptionView />);
    fireEvent.click(getByText('Withdraw from contract here'));
    assert.ok(getByText(/didn't go through/));
  });
});

describe('the page behind Settings', () => {
  it('says where it is paid for, and offers what can happen next to a test one', () => {
    state.status = active;
    const { getByText, queryByText } = render(<SubscriptionView />);
    assert.ok(getByText('Renews Jan 30, 2027'));
    assert.ok(getByText('You subscribed through Apple.'));
    assert.equal(queryByText('Sign out'), null);
    fireEvent.click(getByText('You cancel'));
    assert.deepEqual(state.calls, [['event', { event: 'cancel' }]]);
  });

  it('has nothing to buy on a free account, and nothing at all when it is off', () => {
    state.status = { ...fresh, state: 'included' };
    const { container, rerender } = render(<SubscriptionView />);
    assert.equal(container.querySelectorAll('button').length, 0);
    state.status = null;
    rerender(<SubscriptionView />);
    assert.equal(container.innerHTML, '');
  });
});

describe('withdrawing in two tabs', () => {
  it('says it is done in the tab that came second', () => {
    state.error = { message: 'There is nothing to withdraw from.', data: { code: 'BAD_REQUEST' } };
    state.status = { ...active, state: 'ended', stores: [], pretend: false };
    const { getByText } = render(<SubscriptionView />);
    assert.ok(getByText(/You already withdrew from the contract.*fan@test\.local/));
  });
});

describe('the thank-you after subscribing', () => {
  const thanksIn = () => document.body.textContent?.includes('Thank you for subscribing') ?? false;

  it('shows once, however they came back', () => {
    const page = render(<SubscriptionView paywall />);
    fireEvent.click(page.getByText('Start free trial, then $2.99 a month'));
    page.unmount();

    // Came back without paying, then paid.
    const unpaid = render(<ThanksForSubscribing />);
    assert.equal(thanksIn(), false);
    unpaid.unmount();
    state.status = { ...active, state: 'trial' };
    const paid = render(<ThanksForSubscribing />);
    assert.match(paid.getByTestId('subscription-thanks').textContent!, /first charge is on Jan 30, 2027/);
    fireEvent.click(paid.getByText('Done'));
    assert.equal(thanksIn(), false);
    paid.unmount();
    render(<ThanksForSubscribing />);
    assert.equal(thanksIn(), false);
  });

  it('is not for another account in the same browser', () => {
    const page = render(<SubscriptionView paywall />);
    fireEvent.click(page.getByText('Start free trial, then $2.99 a month'));
    page.unmount();
    state.status = { ...active, email: 'other@test.local' };
    render(<ThanksForSubscribing />);
    assert.equal(thanksIn(), false);
  });
});

describe('the Pro screen', () => {
  /** With plans on, the app's lock is out of the way. */
  const withPlan = (over: Partial<PlanStatus> = {}) => {
    state.status = null;
    state.plan = { ...plan, ...over };
  };

  it('is not asked for while the whole app is what is sold', () => {
    const page = render(<SubscriptionView paywall />);
    assert.equal(page.queryByTestId('pro-paywall'), null);
    assert.equal(state.planAsked, 0);
  });

  it('leads to the review of the price picked, and can be left', () => {
    withPlan({ subscription: { ...fresh, offer: { ...fresh.offer, trialDays: 0 } } });
    const page = render(<SubscriptionView />);
    assert.equal(page.getByText('Review $24.99 yearly').getAttribute('href'), '/preferences/subscription/review?plan=yearly');
    fireEvent.click(page.getByLabelText(/\$2\.99 \/ month/));
    assert.equal(page.getByText('Review $2.99 monthly').getAttribute('href'), '/preferences/subscription/review?plan=monthly');
    assert.ok(page.getByText('Billed annually · USD'));
    assert.equal(page.getByLabelText('Close').getAttribute('href'), '/preferences');
    assert.equal(page.getByText('Continue with Free Logbook').getAttribute('href'), '/preferences');
    assert.deepEqual(state.calls, []);
  });

  it('previews the show it was opened from', () => {
    withPlan();
    const page = render(<SubscriptionView showId="wilco" />);
    assert.ok(page.getByText('For Wilco · Sat, Feb 20, 2027 · 7 PM PT'));
    assert.equal(page.getByText('Preview my free pass').getAttribute('href'), '/preferences/subscription/pass?show=wilco');
    assert.equal(page.getByLabelText('Close').getAttribute('href'), '/shows/wilco');
  });

  it('shows a running pass, and no offer of one once it is used', () => {
    withPlan({ tier: 'pass', passAvailable: false, pass: wilco });
    const page = render(<SubscriptionView />);
    assert.match(page.getByTestId('pro-pass-running').textContent!, /Wilco/);
    assert.equal(page.queryByText('Preview my free pass'), null);
  });

  it('says what is charged and when before the payment page, and sells it once', () => {
    withPlan();
    const page = render(<SubscriptionReview period="yearly" />);
    assert.match(page.getByTestId('pro-review').textContent!, /Due todayNothingDue .*\$24\.99 plus taxRenewsEvery year/);
    assert.match(page.getByTestId('subscription-terms').textContent!, /\$24\.99 a year/);
    assert.equal(page.getByText('Cancel checkout').getAttribute('href'), '/preferences/subscription?checkout=cancelled');
    fireEvent.click(page.getByText('Start free trial, then $24.99 a year'));
    assert.deepEqual(state.calls, [['subscribe', { period: 'yearly', store: 'stripe' }]]);
    page.unmount();
    // Bought on the phone meanwhile, or not for sale here.
    for (const over of [{ tier: 'pro' as const, subscription: active }, { subscription: { ...fresh, soldOnWeb: false } }]) {
      state.went = [];
      withPlan(over);
      const done = render(<SubscriptionReview period="yearly" />);
      assert.deepEqual(state.went, ['/preferences/subscription']);
      assert.equal(done.queryByTestId('pro-review'), null);
      done.unmount();
    }
  });

  it('says why the payment page did not open', () => {
    withPlan({ subscription: { ...fresh, webCheckout: true } });
    state.error = { message: 'down' };
    const page = render(<SubscriptionReview period="monthly" />);
    assert.ok(page.getByRole('alert'));
    fireEvent.click(page.getByText('Start free trial, then $2.99 a month'));
    assert.deepEqual(state.calls, [['checkout', { period: 'monthly' }]]);
  });

  it('tells a matinee from the evening show, and says what the pass does before it is used', () => {
    withPlan();
    state.shows = [{ ...play, id: 'matinee', start: '1 PM PT' }, play];
    const picker = render(<ShowPass />);
    const rows = picker.getAllByRole('listitem').map((row) => row.textContent);
    assert.deepEqual(rows, ['1 PM PT', '7 PM PT'].map((time) => `${time} · Sat, Feb 20, 2027The PlayFox Theater · Oakland`));
    assert.equal(picker.getAllByRole('link', { name: /The Play/ })[1]!.getAttribute('href'), '/preferences/subscription/pass?show=play');
    picker.unmount();

    const page = render(<ShowPass show="play" />);
    const text = page.getByTestId('pass-preview').textContent!;
    assert.match(text, /Would cover through Sat, Feb 20, 2027 · 7 PM PTConfirm a ticket before then/);
    assert.match(text, /up to 5 emails/);
    assert.doesNotMatch(text, /Predicted setlist/);
    assert.deepEqual(state.calls, []);
    fireEvent.click(page.getByText('Activate for this show'));
    assert.deepEqual(state.calls, [['claim', { showId: 'play' }]]);
  });

  it('opens two tickets that look the same instead of using the pass on either', () => {
    withPlan();
    const twin = { ...play, start: null, seat: 'GA', lookalike: true };
    state.shows = [twin, { ...twin, id: 'again' }];
    const picker = render(<ShowPass show="play" />);
    assert.ok(picker.getByText('Your pass is safe'));
    assert.equal(picker.getByRole('link', { name: /Check saved ticket 2/ }).getAttribute('href'), '/preferences/subscription/pass?check=again');
    assert.equal(picker.queryByText('Activate for this show'), null);
    picker.unmount();

    state.ticket = { show: { ...twin, note: 'Evening with Alex' }, zone: 'Pacific Time', time: null, other: 'again' };
    const page = render(<ShowPass check="play" />);
    assert.ok(page.getByText('Evening with Alex'));
    fireEvent.click(page.getByText('Save time'));
    assert.ok(page.getByText('Check the start on your ticket.'));
    assert.deepEqual(state.calls, []);
    fireEvent.change(page.getByLabelText('Start on your ticket · Pacific Time'), { target: { value: '19:00' } });
    fireEvent.click(page.getByText('Save time'));
    assert.deepEqual(state.calls, [['confirm', { showId: 'play', time: '19:00' }]]);
    assert.equal(page.getByText('Check the other ticket').getAttribute('href'), '/preferences/subscription/pass?check=again');
    page.unmount();

    // One typed before comes back to be corrected, from the preview with its note.
    const typed = { ...play, typed: true, note: 'Evening with Alex' };
    state.shows = [typed];
    const preview = render(<ShowPass show="play" />);
    assert.ok(preview.getByText('Evening with Alex'));
    assert.equal(preview.getByText('Change start time').getAttribute('href'), '/preferences/subscription/pass?check=play');
    preview.unmount();
    state.ticket = { show: typed, zone: 'Pacific Time', time: '19:00', other: null };
    const again = render(<ShowPass check="play" />);
    assert.equal((again.getByLabelText(/Start on your ticket/) as HTMLInputElement).value, '19:00');
    assert.equal(again.queryByText('Check the other ticket'), null);
    again.unmount();

    // It was told apart meanwhile.
    state.ticket = null;
    state.went = [];
    render(<ShowPass check="play" />);
    assert.deepEqual(state.went, ['/preferences/subscription/pass']);
  });

  it('keeps a pass from being used where it does nothing, or on no show', () => {
    withPlan({ emailImport: false });
    state.shows = [play];
    const page = render(<ShowPass show="play" />);
    assert.ok(page.getByText(/Keep your pass for another one/));
    assert.equal(page.queryByText('Activate for this show'), null);
    state.shows = [];
    page.rerender(<ShowPass show="play" />);
    assert.ok(page.getByText('No dated shows yet'));
    assert.equal(page.getByText('Find a show').getAttribute('href'), '/discover');
  });

  it('leads back to the show it was opened from, whatever it is showing', () => {
    const leadsBack = (screen: string, show = 'play', to = '/shows/play') => {
      const page = render(<ShowPass show={show} fromShow />);
      const back = within(page.getByTestId(screen)).getByRole('link', { name: 'Back' });
      assert.equal(back.getAttribute('href'), to, screen);
      page.unmount();
    };
    withPlan();
    state.shows = [play];
    leadsBack('pass-preview');
    // An address someone made up stays a show's.
    leadsBack('pass-picker', '../preferences', '/shows/..%2Fpreferences');
    state.shows = [{ ...play, start: null, lookalike: true }];
    leadsBack('pass-picker');
    state.showsFailed = true;
    leadsBack('pass-loading');
    withPlan({ tier: 'pass', passAvailable: false, pass: wilco });
    leadsBack('pass-taken');
    withPlan({ passAvailable: false });
    leadsBack('pass-ended');
  });

  it('can load the shows again', () => {
    withPlan();
    state.showsFailed = true;
    fireEvent.click(render(<ShowPass />).getByText(/Try again/));
    assert.deepEqual(state.calls, [['again']]);
  });

  it('says what a running pass covers, when another phone used it, and when it is over', () => {
    withPlan({ tier: 'pass', passAvailable: false, pass: wilco, passEmails: 2 });
    const running = render(<ShowPass show="wilco" />);
    assert.match(running.getByTestId('pass-active').textContent!, /Active through .*2 of 5 emails used/);
    running.unmount();

    const other = render(<ShowPass show="play" />);
    assert.match(other.getByTestId('pass-taken').textContent!, /Wilco.*Your original choice stays covered/);
    assert.equal(other.queryByText('Activated on another device'), null);
    other.unmount();
    state.claimError = { message: 'Your pass is already used on another show.', data: { code: 'CONFLICT' } };
    const raced = render(<ShowPass show="play" />);
    assert.ok(raced.getByText('Activated on another device'));
    assert.equal(raced.getByText('View covered show').getAttribute('href'), '/shows/wilco');
    raced.unmount();

    withPlan({ passAvailable: false });
    const ended = render(<ShowPass show="wilco" />);
    assert.match(ended.getByTestId('pass-ended').textContent!, /No subscription started/);
    ended.unmount();

    withPlan({ tier: 'pro', passAvailable: false, subscription: active });
    render(<ShowPass show="wilco" />);
    assert.deepEqual(state.went, ['/preferences/subscription']);
  });

  it('says why the pass was refused, and that a lost reply can be tried again', () => {
    withPlan();
    for (const [error, words] of [
      [{ message: 'This show is over.', data: { code: 'BAD_REQUEST' } }, 'This show is over.'],
      [{ message: 'fetch failed' }, /Try again in a minute/],
    ] as const) {
      state.calls = [['claim', { showId: 'play' }]];
      state.claimError = error;
      const page = render(<ShowPass show="play" />);
      assert.ok(page.getByText(words));
      page.unmount();
    }
    // Asked again, the list no longer has a show that is over.
    state.claimError = { message: 'This show is over.', data: { code: 'BAD_REQUEST' } };
    state.shows = [wilco];
    const list = within(render(<ShowPass show="play" />).getByTestId('pass-picker'));
    assert.equal(list.getByRole('alert').textContent, 'This show is over.');
  });

  it('sells nothing where the website does not, and nothing to Pro', () => {
    withPlan({ subscription: { ...fresh, soldOnWeb: false } });
    const page = render(<SubscriptionView />);
    assert.ok(page.getByTestId('subscription-not-sold'));
    assert.equal(page.queryByText(/a month/), null);
    page.unmount();
    withPlan({ tier: 'pro', subscription: active });
    assert.equal(render(<SubscriptionView />).queryByTestId('pro-paywall'), null);
  });

  it('waits until a payment is sorted out, or a withdrawal has been read', () => {
    withPlan({ subscription: { ...active, state: 'unpaid', stores: ['stripe'], pretend: false } });
    const unpaid = render(<SubscriptionView />);
    assert.equal(unpaid.queryByTestId('pro-paywall'), null);
    assert.ok(unpaid.getByText(/Compare plans/));
    unpaid.unmount();
    // Comparing sells nothing while that payment is open.
    const compared = render(<SubscriptionView compare />);
    assert.ok(compared.getByTestId('pro-paywall'));
    assert.equal(compared.queryByText(/^Review \$/), null);
    compared.unmount();

    withPlan();
    const confirming = render(<SubscriptionView paywall confirming />);
    assert.ok(confirming.getByText('Payment received'));
    assert.equal(confirming.queryByTestId('pro-paywall'), null);
    confirming.unmount();

    state.withdrawn = { refund: { amount: 24.99, currency: 'usd' }, open: false, finished: true };
    const withdrawn = render(<SubscriptionView />);
    assert.ok(withdrawn.getByText(/on its way back to you/));
    assert.equal(withdrawn.queryByTestId('pro-paywall'), null);
  });
});

describe('the subscription while plans apply', () => {
  beforeEach(() => {
    state.status = null;
    state.withdrawn = undefined;
  });
  const pro = { tier: 'pro', passAvailable: false } as const;

  it('keeps two stores apart, each with its own way to manage it', () => {
    state.plan = {
      ...plan,
      ...pro,
      subscription: { ...active, stores: ['app_store', 'stripe'], pretend: false },
      stores: (['app_store', 'stripe'] as const).map((store) => ({ store, state: 'active', endsAt: active.endsAt! })),
    };
    const page = render(<SubscriptionView />);
    assert.ok(page.getByText(/overlapping renewals/));
    assert.match(page.getByText('Manage Apple subscription').closest('a')!.href, /apple\.com/);
    fireEvent.click(page.getByText('Manage web subscription'));
    assert.deepEqual(state.calls, [['manage', undefined]]);
  });

  it('has only the test buttons for a pretend one', () => {
    state.plan = {
      ...plan,
      ...pro,
      subscription: active,
      stores: [{ store: 'app_store', state: 'active', endsAt: active.endsAt! }],
    };
    const page = render(<SubscriptionView />);
    assert.equal(page.getByText('Manage billing').closest('a, button'), null);
    fireEvent.click(page.getByRole('button', { name: /cancel/i }));
    assert.deepEqual(state.calls, [['event', { event: 'cancel' }]]);
  });

  it('says how the payment page was left, unless Pro came all the same', () => {
    state.plan = plan;
    const cancelled = render(<SubscriptionView left="cancelled" />);
    assert.ok(cancelled.getByText('No purchase was made. Your saved shows are here.'));
    cancelled.unmount();
    const interrupted = render(<SubscriptionView left="interrupted" />);
    assert.ok(interrupted.getByText('Pro is still off'));
    interrupted.unmount();
    state.plan = { ...plan, ...pro, subscription: active };
    assert.ok(render(<SubscriptionView left="interrupted" />).getByTestId('plan-subscription'));
  });

  it('asks again while a payment is confirmed, by itself and when told to', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = render(<ConfirmingPurchase />);
    fireEvent.click(page.getByRole('button', { name: 'Check purchase' }));
    assert.deepEqual(state.went, ['refresh']);
    assert.ok(page.getByText(/Not confirmed yet/));
    act(() => t.mock.timers.tick(15_000));
    assert.deepEqual(state.went, ['refresh', 'refresh']);
  });

  it('looks for a purchase, and helps when there is none', async () => {
    state.plan = plan;
    const page = render(<RestorePurchases />);
    fireEvent.click(page.getByRole('button', { name: 'Check purchases' }));
    await act(async () => {});
    assert.deepEqual(state.calls, [['refresh', undefined]]);
    assert.ok(page.getByText('Check your account'));
    fireEvent.click(page.getByRole('button', { name: 'Try again' }));
    state.found = true;
    fireEvent.click(page.getByRole('button', { name: 'Check purchases' }));
    await act(async () => {});
    assert.deepEqual(state.went, ['/preferences/subscription']);
  });

  it('sends someone whose renewal failed to that, not to "no purchase found"', async () => {
    state.plan = { ...plan, subscription: { ...active, state: 'unpaid', pretend: false } };
    const page = render(<RestorePurchases />);
    fireEvent.click(page.getByRole('button', { name: 'Check purchases' }));
    await act(async () => {});
    assert.equal(page.queryByText('Check your account'), null);
    assert.deepEqual(state.went, ['/preferences/subscription']);
  });

  it("explains Stripe's page only for a payment on Stripe", () => {
    const withStores = (apple: 'active' | 'payment_problem', web: 'active' | 'payment_problem') => {
      state.plan = {
        ...plan,
        ...pro,
        subscription: { ...active, stores: ['app_store', 'stripe'], pretend: false },
        stores: [
          { store: 'app_store', state: apple, endsAt: active.endsAt! },
          { store: 'stripe', state: web, endsAt: active.endsAt! },
        ],
      };
      const page = render(<SubscriptionView />);
      assert.ok(page.getByText("Payment didn't go through"));
      const explained = page.queryByText(/Pay failed amount/) !== null;
      page.unmount();
      return explained;
    };
    assert.equal(withStores('payment_problem', 'active'), false);
    assert.equal(withStores('active', 'payment_problem'), true);
  });

  it('keeps Restore purchases next to the right to withdraw', () => {
    const subscription: SubscriptionStatus = { ...active, stores: ['stripe'], pretend: false };
    state.plan = { ...plan, ...pro, subscription, stores: [{ store: 'stripe', state: 'active', endsAt: active.endsAt! }] };
    state.withdrawal = { until: '2027-01-27T12:00:00.000Z', refund: null };
    const page = render(<SubscriptionView />);
    assert.ok(page.getByText('Restore purchases'));
    fireEvent.click(page.getByText('Withdraw from contract here'));
    assert.ok(page.getByText('Confirm withdrawal'));
    fireEvent.click(page.getByText('Keep my subscription'));
    assert.ok(page.getByTestId('plan-subscription'));
  });
});

describe('choosing active follows', () => {
  const follow = (id: string, active: boolean) => ({ id, name: id.toUpperCase(), active });
  beforeEach(() => {
    state.follows = {
      artists: [follow('a', true), follow('b', true), follow('c', true), follow('d', false)],
      venues: [follow('v', true), follow('w', false)],
      limits: { artists: 3, venues: 1 },
    };
  });

  it('starts with what counts now, and keeps only what fits', async () => {
    const page = render(<ActiveFollows />);
    const keep = () => page.getByRole('button', { name: 'Keep my selection' }) as HTMLButtonElement;
    assert.equal(page.getByRole('button', { name: 'D' }).getAttribute('aria-pressed'), 'false');
    fireEvent.click(page.getByRole('button', { name: 'D' }));
    fireEvent.click(page.getByRole('button', { name: 'W' }));
    assert.equal(page.getByRole('alert').textContent, 'Choose up to 3 artists and 1 venue.');
    assert.equal(keep().disabled, true);
    fireEvent.click(page.getByRole('button', { name: 'A' }));
    fireEvent.click(page.getByRole('button', { name: 'V' }));
    fireEvent.click(keep());
    await act(async () => {});
    assert.deepEqual(state.calls, [['active', { artistIds: ['b', 'c', 'd'], venueIds: ['w'] }]]);
    assert.deepEqual(state.went, ['/preferences/subscription']);
  });

  it('has nothing to choose with Pro', () => {
    state.follows!.limits = null;
    const page = render(<ActiveFollows />);
    assert.ok(page.getByText(/everything you follow is active/));
    assert.equal(page.queryByRole('button'), null);
  });
});

describe('the pass on a show page', () => {
  it('leads to the coverage of that show and back, and is hidden while plans are off', () => {
    state.status = null;
    state.plan = plan;
    const page = render(<ShowPassCard showId="wilco" date="2027-02-20" over={false} />);
    assert.match(page.getByText('Preview coverage').closest('a')!.href, /pass\?show=wilco&from=show$/);
    page.unmount();
    state.plan = null;
    assert.equal(render(<ShowPassCard showId="wilco" date="2027-02-20" over={false} />).queryByTestId('show-pass-card'), null);
  });
});
