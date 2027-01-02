import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

/** The cards about a show's schedule and its private calendar, with a stand-in server. */

const require = createRequire(import.meta.url);
const calls: [string, unknown][] = [];
const toasts: string[] = [];
let schedule: Record<string, unknown> | null;
let calendar: Record<string, unknown> | null;

const mutation = (name: string, answer?: unknown) => ({
  useMutation: (options: { onSuccess?: (data: unknown) => unknown }) => ({
    isPending: false,
    mutate: (input?: unknown) => {
      calls.push([name, input]);
      void options.onSuccess?.(answer);
    },
  }),
});
// By resolved path: the components load sonner's CommonJS build.
mock.module(pathToFileURL(require.resolve('sonner')).href, { namedExports: { toast: { success: (t: string) => toasts.push(t), error: (t: string) => toasts.push(t) } } });
mock.module('next/navigation', { namedExports: { notFound: () => { throw new Error('not found'); } } });
mock.module('../../lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({ schedule: { invalidate: async () => {}, forShow: { invalidate: async () => {} } } }),
      shows: {
        detail: {
          useQuery: () => ({
            data: {
              kind: 'concert', productionName: null, date: '2027-04-09', ticketUrl: 'https://tickets.example/1',
              venue: { name: 'The Independent', city: 'San Francisco' },
              showPerformers: [{ role: 'headliner', sortOrder: 0, performer: { id: 'p', name: 'North Coast' } }],
            },
          }),
        },
      },
      schedule: {
        forShow: { useQuery: () => ({ data: schedule }) },
        calendar: { useQuery: () => ({ data: calendar }) },
        acknowledge: mutation('acknowledge'),
        setRefundReminder: mutation('refund'),
        setDeliveryReminder: mutation('delivery'),
        subscribe: mutation('subscribe', { url: 'https://showbook.test/api/calendar/x.ics' }),
        revoke: mutation('revoke'),
      },
    },
  },
});
type Cards = typeof import('../schedule');
let CheckResale: Cards['CheckResale'];
let DeliveryReminder: Cards['DeliveryReminder'];
let PrivateCalendar: Cards['PrivateCalendar'];
let PrivateCalendarEntry: Cards['PrivateCalendarEntry'];
let PrivateCalendarRow: Cards['PrivateCalendarRow'];
let ScheduleChange: Cards['ScheduleChange'];
before(async () => {
  ({ CheckResale, DeliveryReminder, PrivateCalendar, PrivateCalendarEntry, PrivateCalendarRow, ScheduleChange } = await import('../schedule'));
});

const CHANGE = {
  id: 'c1', kind: 'moved', title: 'Schedule changed', detail: 'Your tickets stay.', previously: 'Sat, Feb 6, 2027', now: 'Sat, Feb 27, 2027',
  directionsUrl: null, checked: 'Official seller', passRestored: false, passUsedSince: false, canAcknowledge: true,
};
const REFUND = { deadline: null, detail: 'No deadline.', url: 'https://tickets.example/refund', reminder: false, canRemind: false };

beforeEach(() => {
  calls.length = 0;
  toasts.length = 0;
  schedule = { change: null, refund: null, conflict: null, delivery: null, calendar: null, hasPhone: true };
  calendar = { tier: 'pro', url: null, show: null };
});
afterEach(cleanup);

describe('a changed schedule', () => {
  it('shows nothing when nothing changed, or while it is off', () => {
    assert.equal(render(<ScheduleChange showId="s1" />).container.innerHTML, '');
    schedule = null;
    for (const card of [<ScheduleChange key="a" showId="s1" />, <DeliveryReminder key="b" showId="s1" />, <PrivateCalendarRow key="c" showId="s1" />]) {
      assert.equal(render(card).container.innerHTML, '');
    }
  });

  it('says what it was and is, links the other show, and can be put away', () => {
    schedule = { ...schedule, change: { ...CHANGE, directionsUrl: 'https://maps.example' }, conflict: { showId: 's2', title: 'Overlaps with Jeff', detail: '8 PM' } };
    const page = render(<ScheduleChange showId="s1" />);
    page.getByText('Sat, Feb 6, 2027');
    page.getByText('Sat, Feb 27, 2027');
    assert.equal(page.getByText('Check other show').getAttribute('href'), '/shows/s2');
    assert.equal(page.getByText('Directions to the new venue').getAttribute('href'), 'https://maps.example');
    fireEvent.click(page.getByText('Got it'));
    assert.deepEqual(calls, [['acknowledge', { showId: 's1', changeId: 'c1' }]]);
  });

  it('a cancelled one stays, and says whether the pass came back', () => {
    const cancelled = { ...CHANGE, kind: 'cancelled', now: null, canAcknowledge: false };
    schedule = { ...schedule, change: cancelled, refund: REFUND };
    const page = render(<ScheduleChange showId="s1" />);
    assert.equal(page.queryByText('Got it'), null);
    assert.equal(page.queryByText('Free pass restored'), null);
    page.getByText('Sale and delivery reminders stopped.');
    assert.equal(page.queryByText(/Remind me/), null);
    assert.equal(page.getByText('Official refund instructions').getAttribute('href'), REFUND.url);
    cleanup();
    schedule = { ...schedule, change: { ...cancelled, passRestored: true } };
    render(<ScheduleChange showId="s1" />).getByText('Free pass restored');
    cleanup();
    schedule = { ...schedule, change: { ...cancelled, passUsedSince: true } };
    const used = render(<ScheduleChange showId="s1" />);
    used.getByText(/^Your free pass came back, and you have used it for another performance\. Sale and/);
    assert.equal(used.queryByText(/You can use it/), null);
  });

  it('the refund reminder turns on and off, and says where it goes', () => {
    schedule = { ...schedule, refund: { ...REFUND, deadline: 'Request by Jan 21', canRemind: true } };
    let page = render(<ScheduleChange showId="s1" />);
    fireEvent.click(page.getByText('Remind me a day before'));
    cleanup();
    schedule = { ...schedule, refund: { ...REFUND, deadline: 'Request by Jan 21', reminder: true }, hasPhone: false };
    page = render(<ScheduleChange showId="s1" />);
    page.getByText(/Showbook iPhone app/);
    fireEvent.click(page.getByText('Reminder set · the day before'));
    assert.deepEqual(calls.map(([, input]) => (input as { on: boolean }).on), [true, false]);
  });
});

describe('a delivery reminder', () => {
  it('is set, and removed', async () => {
    schedule = { ...schedule, delivery: { date: null, label: 'Waiting for delivery?', lastDay: '2099-02-20' } };
    let page = render(<DeliveryReminder showId="s1" />);
    fireEvent.click(page.getByText('Waiting for delivery?'));
    fireEvent.change(page.getByLabelText('Check on'), { target: { value: '2099-02-14' } });
    await act(async () => void fireEvent.click(page.getByText('Save reminder')));
    assert.equal(page.queryByText('Ticket delivery'), null);
    cleanup();
    schedule = { ...schedule, delivery: { date: '2099-02-14', label: 'Check delivery', lastDay: '2099-02-20' }, hasPhone: false };
    page = render(<DeliveryReminder showId="s1" />);
    fireEvent.click(page.getByText('Check delivery'));
    page.getByText(/Showbook iPhone app/);
    await act(async () => void fireEvent.click(page.getByText('Remove reminder')));
    assert.deepEqual(calls.map(([, input]) => (input as { date: string | null }).date), ['2099-02-14', null]);
  });
});

describe('the private calendar', () => {
  it('opens from a show and from the calendar', () => {
    schedule = { ...schedule, calendar: { label: 'Check conflicts or subscribe' } };
    assert.equal(render(<PrivateCalendarRow showId="s1" />).getByRole('link').getAttribute('href'), '/shows/s1/calendar');
    cleanup();
    assert.equal(render(<PrivateCalendarEntry />).getByRole('link').getAttribute('href'), '/preferences/calendar');
  });

  it('has a link to copy, and asks before it revokes it', async () => {
    calendar = { tier: 'pass', url: 'https://showbook.test/x.ics', show: { id: 's1', title: 'Golden Hour', line: 'Feb 20', conflict: { showId: 's2', title: 'Possible same-day conflict', detail: 'x' } } };
    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    const page = render(<PrivateCalendar showId="s1" />);
    page.getByText('Only this show is included.');
    await act(async () => void fireEvent.click(page.getByText('Copy private link')));
    assert.deepEqual(copied, ['https://showbook.test/x.ics']);
    fireEvent.click(page.getByText('Revoke link'));
    fireEvent.click(page.getByText('Keep link'));
    assert.equal(calls.length, 0);
    fireEvent.click(page.getByText('Revoke link'));
    await act(async () => void fireEvent.click(page.getAllByText('Revoke link').at(-1)!));
    assert.deepEqual(calls, [['revoke', undefined]]);
    assert.deepEqual(toasts, ['Private link copied', 'Calendar link revoked']);
  });

  it('offers the plans without one, and a revoke for a link that is still there', () => {
    calendar = { tier: 'none', url: 'https://showbook.test/x.ics', show: null };
    const page = render(<PrivateCalendar />);
    assert.equal(page.getByText('See options').getAttribute('href'), '/preferences/subscription');
    assert.equal(page.queryByText('Subscribe privately'), null);
    assert.equal(page.queryByText('Copy private link'), null);
    page.getByText('Revoke link');
  });
});

it('the resale page asks the seller first and gives the others only the name', () => {
  const page = render(<CheckResale showId="s1" />);
  page.getByText('The Independent · San Francisco · Fri, Apr 9, 2027');
  assert.equal(page.getByText('Check official seller').getAttribute('href'), 'https://tickets.example/1');
  assert.match(page.getByText('StubHub').closest('a')!.href, /\?q=North%20Coast$/);
});
