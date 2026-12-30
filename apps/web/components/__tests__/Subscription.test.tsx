import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { SubscriptionStatus } from '@showbook/shared';

const fresh: SubscriptionStatus = {
  state: 'none',
  stores: [],
  sandbox: false,
  pretend: false,
  webCheckout: false,
  period: null,
  endsAt: null,
  email: 'fan@test.local',
  offer: { monthlyUsd: 2.99, yearlyUsd: 19.99, trialDays: 14 },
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

const state: {
  status: SubscriptionStatus | null;
  calls: unknown[];
  went: string[];
  error?: { message: string; data?: { code: string } };
} = {
  status: fresh,
  calls: [],
  went: [],
};
const mutation = (name: string) => ({
  useMutation: (opts: { onSuccess?: (data: { url: string }) => void; onSettled?: () => void }) => ({
    isPending: false,
    error: name === 'checkout' ? (state.error ?? null) : null,
    mutate: (input: unknown) => {
      state.calls.push([name, input]);
      opts.onSuccess?.({ url: '#stripe' });
      opts.onSettled?.();
    },
  }),
});
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({ subscription: { status: { invalidate: async () => {} } } }),
      subscription: {
        status: { useQuery: () => ({ data: state.status }) },
        testSubscribe: mutation('subscribe'),
        testEvent: mutation('event'),
        checkout: mutation('checkout'),
        manage: mutation('manage'),
      },
    },
  },
});
mock.module('next/navigation', {
  namedExports: {
    useRouter: () => ({
      replace: (to: string) => state.went.push(to),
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
before(async () => {
  ({ SubscriptionView } = await import('../SubscriptionView'));
});
beforeEach(() => {
  cleanup();
  state.status = fresh;
  state.calls = [];
  state.went = [];
  state.error = undefined;
});

describe('the subscribe page', () => {
  it('says what will be charged and when, for the price picked', () => {
    const { getByText, getByLabelText, getByTestId } = render(<SubscriptionView paywall />);
    const terms = () => getByTestId('subscription-terms').textContent ?? '';
    assert.match(terms(), /Free for 14 days\. Then \$2\.99 a month plus tax/);
    assert.ok(getByText('fan@test.local'));
    assert.equal(getByText('terms').getAttribute('href'), '/terms');
    assert.equal(getByText('privacy policy').getAttribute('href'), '/privacy');
    fireEvent.click(getByLabelText('$19.99 a year'));
    assert.match(terms(), /\$19\.99 a year/);
    fireEvent.click(getByText('Start 14-day free trial'));
    assert.deepEqual(state.calls, [['subscribe', { period: 'yearly', store: 'stripe' }]]);
    assert.deepEqual(state.went, []);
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
      offer: { ...fresh.offer, yearlyUsd: null, trialDays: 0 },
    };
    const { getByRole, queryByText, getByTestId } = render(<SubscriptionView paywall />);
    assert.equal(queryByText(/a year/), null);
    assert.match(getByTestId('subscription-notice').textContent ?? '', /still here/);
    assert.ok(getByRole('button', { name: 'Subscribe' }));
  });
});

describe('paying with Stripe', () => {
  it("goes to Stripe's page, and names it for the bank statement", () => {
    state.status = { ...fresh, webCheckout: true };
    const { getByText } = render(<SubscriptionView paywall />);
    assert.ok(getByText(/Your statement will show LINK\.COM/));
    fireEvent.click(getByText('Start 14-day free trial'));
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
    assert.equal(queryByText('Start 14-day free trial'), null);
  });

  it('sends a subscriber there to cancel or fix the card, with no test buttons', () => {
    state.status = { ...active, stores: ['stripe'], pretend: false, webCheckout: true };
    const { getByText, queryByText, rerender } = render(<SubscriptionView />);
    fireEvent.click(getByText('Manage subscription'));
    assert.deepEqual(state.calls, [['manage', undefined]]);
    assert.equal(queryByText('You cancel'), null);
    state.status = { ...state.status, state: 'payment_problem' };
    rerender(<SubscriptionView />);
    assert.ok(getByText('Update payment method'));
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
