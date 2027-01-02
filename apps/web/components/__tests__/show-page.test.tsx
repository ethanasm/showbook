/**
 * The show page through a show's life: the ticket's looks, what the Overview
 * tab puts first, and the "Show options" dialog.
 */
import { afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { showNight, type KeptNews, type ShowClock, type VenueInfo } from '@showbook/shared';
import type { OverviewTab as Overview } from '../show-tabs/OverviewTab';
import { DeleteShowConfirmModal } from '../show-tabs/DeleteShowConfirmModal';
import { ShowHero } from '../show-page/ShowHero';
import { ShowMenu } from '../show-page/ShowMenu';

afterEach(cleanup);

/** What the server says about the watched show's sale. Null while the alert screens are off. */
let sales: unknown = null;
/** What changed about the show. Null while schedule changes are off. */
let schedule: unknown = null;
let forecast: unknown = null;
const forecastAsked: boolean[] = [];
mock.module('@/lib/trpc', { namedExports: { trpc: {
  sales: { forShow: { useQuery: () => ({ data: sales }) } },
  schedule: {
    forShow: { useQuery: () => ({ data: schedule }) },
    setDeliveryReminder: { useMutation: () => ({ mutate: () => {}, isPending: false }) },
  },
  shows: {
    forecast: {
      useQuery: (_input: unknown, { enabled }: { enabled: boolean }) => {
        forecastAsked.push(enabled);
        return { data: enabled ? forecast : undefined };
      },
    },
  },
  useUtils: () => ({ schedule: { forShow: { invalidate: () => {} } } }),
} } });
let plan: unknown = null;
mock.module('@/lib/useSubscription', { namedExports: { useSubscription: () => ({ plan }) } });
let OverviewTab: typeof Overview;
before(async () => {
  ({ OverviewTab } = await import('../show-tabs/OverviewTab'));
});

const clock: ShowClock = {
  zone: 'PT',
  start: '19:00',
  doors: '18:30',
  ends: null,
  dayStartsAt: '2027-02-20T08:00:00.000Z',
  doorsAt: '2027-02-21T02:30:00.000Z',
  startsAt: '2027-02-21T03:00:00.000Z',
  endsAt: null,
  overAt: '2027-02-21T12:00:00.000Z',
};
const show = {
  id: 's1',
  kind: 'concert',
  state: 'ticketed' as 'past' | 'ticketed' | 'watching',
  ticketStatus: null as 'sold_out' | 'cancelled' | null,
  date: '2027-02-20',
  endDate: null,
  clock: clock as ShowClock | null,
  plan: null as Parameters<typeof OverviewTab>[0]['show']['plan'],
  listing: null as Parameters<typeof OverviewTab>[0]['show']['listing'],
  venueInfo: { address: null, curfew: null, rules: null } as VenueInfo,
  news: [] as KeptNews[],
  takesVenueEmail: false,
  ticketUrl: 'https://tickets.example/1' as string | null,
  seat: 'Sec C · Row 9 · 14–15' as string | null,
  pricePaid: '120.00' as string | null,
  ticketCount: 2,
  attendance: null as 'missed' | 'sold' | null,
  venue: { id: 'v1', name: 'Greek Theatre', city: 'Berkeley', stateRegion: 'CA', outdoorSource: null as string | null },
};
const weekBefore = Date.parse('2027-02-12T20:00:00Z');
const evening = Date.parse('2027-02-21T01:48:00Z');

function overview(over: Partial<typeof show> = {}, now = weekBefore, rest: Partial<Parameters<typeof OverviewTab>[0]> = {}) {
  const it = { ...show, ...over };
  return render(
    <OverviewTab
      show={it}
      night={showNight(it, now)}
      now={now}
      note=""
      lineup={[]}
      songs={[]}
      onEditAttendance={() => {}}
      onEditTicket={() => {}}
      onEditPlan={() => {}}
      {...rest}
    />,
  );
}

function hero(over: Partial<typeof show> = {}, now = weekBefore, photo: string | null = '/api/performer-photo/p1', run?: string) {
  const it = { ...show, ...over };
  return render(<ShowHero show={it} night={showNight(it, now)} title="Golden Hour" run={run} photo={photo} action={<button>Open tickets</button>} />);
}

describe('the free pass on the show page', () => {
  afterEach(() => {
    plan = null;
  });

  it('stays for as long as the pass can run, with or without a date', () => {
    plan = { tier: 'pass', passAvailable: false, pass: { id: show.id, title: 'Golden Hour', until: null } };
    const shown = (over: Parameters<typeof overview>[0] & { schedule?: 'postponed' }, now?: number) => {
      const card = overview(over, now).queryByTestId('show-pass-card')?.textContent ?? null;
      cleanup();
      return card;
    };
    assert.match(shown({})!, /^Show PassActive\. Waiting for a new date\./);
    assert.ok(shown({}, evening));
    assert.ok(shown({ schedule: 'postponed' }));
    assert.ok(shown({ state: 'watching' }));
    assert.ok(shown({ clock: { ...clock, endsAt: '2027-02-21T07:00:00.000Z' } }, Date.parse('2027-02-21T07:30:00Z')), 'after the end, until the night is over');
    assert.equal(shown({ ticketStatus: 'cancelled' }), null);
    assert.equal(shown({ state: 'past' }), null);
  });
});

describe('ShowHero', () => {
  it('is the yellow ticket until its day, with the seat on the stub', () => {
    const view = hero();
    assert.equal(view.getByTestId('show-hero').dataset.look, 'daily');
    assert.match(view.getByTestId('show-stub').textContent!, /Sec C · Row 9 · 14\u2060–\u206015/);
    assert.equal(view.getByTestId('show-countdown').textContent, '8 days to go');
    assert.match(view.container.textContent!, /Sat, Feb 20 · 7 PM PT/);
  });

  it('turns into the wide photo on show day, counting down to doors', () => {
    const view = hero({}, evening);
    assert.equal(view.getByTestId('show-hero').dataset.look, 'night');
    assert.match(view.getByTestId('show-stub').textContent!, /42m.*Until doors.*Open tickets/);
    assert.match(view.container.textContent!, /15 · Doors 6:30 PM PT/);
    assert.equal(view.getByTestId('show-status').textContent, 'Tonight');
  });

  it('stays yellow on show day without a photo, or with one that will not load', () => {
    assert.equal(hero({}, evening, null).getByTestId('show-hero').dataset.look, 'daily');
    cleanup();
    const view = hero({}, evening);
    fireEvent.error(view.container.querySelector('img')!);
    assert.equal(view.getByTestId('show-hero').dataset.look, 'daily');
    assert.equal(view.container.querySelector('img'), null);
  });

  it('offline on the night puts the saved seat where the button was', () => {
    const view = render(
      <ShowHero show={show} night={showNight(show, evening)} title="Golden Hour" photo={null} offline action={<button>Open tickets</button>} />,
    );
    assert.match(view.getByTestId('show-stub').textContent!, /Sec C.*Saved seat.*Bring your official ticket/);
    assert.equal(view.queryByText('Open tickets'), null);
  });

  it('is neutral and has no stub once it is over', () => {
    const view = hero({ state: 'past' });
    assert.equal(view.getByTestId('show-hero').dataset.look, 'archive');
    assert.equal(view.queryByTestId('show-stub'), null);
    assert.match(view.container.textContent!, /2027/);
  });

  it('has no stub while only watching, and says when it is sold out', () => {
    const view = hero({ state: 'watching', ticketStatus: 'sold_out' });
    assert.equal(view.queryByTestId('show-stub'), null);
    assert.equal(view.getByTestId('show-status').textContent, 'Sold out');
  });

  it('gives a watched show a stub where the page asks for one', () => {
    const watched = { ...show, state: 'watching' as const, seat: null };
    const view = render(
      <ShowHero show={watched} night={showNight(watched, weekBefore)} title="Golden Hour" photo={null} watchStub action={<button>Show details</button>} />,
    );
    assert.match(view.getByTestId('show-stub').textContent!, /Show details/);
  });
});

describe('OverviewTab', () => {
  it('puts the ticket and the note first when you have tickets', () => {
    const view = overview({}, weekBefore, { note: 'Meet Maya by the fountain.' });
    assert.match(view.getByTestId('ticket-card').textContent!, /Tickets2Total paid\$120\.00 USD/);
    assert.match(view.getByTestId('note-card').textContent!, /Meet Maya/);
    assert.equal(view.getByTestId('add-to-calendar').getAttribute('href'), '/api/shows/s1/ical');
    assert.equal(view.queryByTestId('lineup-card'), null);
  });

  it('leads a watched show with its booking page and "I have tickets"', () => {
    let asked = 0;
    const view = overview({ state: 'watching' }, weekBefore, { onEditTicket: () => { asked += 1; } });
    assert.equal(view.getByTestId('action-open-tickets').getAttribute('href'), 'https://tickets.example/1');
    assert.equal(view.queryByTestId('ticket-card'), null);
    fireEvent.click(view.getByTestId('have-tickets-row'));
    assert.equal(asked, 1);
  });

  it('puts the next sale in the place of the booking card, except on a show that is off', () => {
    sales = {
      state: 'ok',
      sales: [],
      nextId: null,
      reminder: null,
      officialUrl: 'https://tickets.example/1',
      offSale: true,
    };
    try {
      const view = overview({ state: 'watching' });
      assert.match(view.getByTestId('sale-card').textContent!, /^Currently off sale/);
      assert.equal(view.queryByTestId('watch-card'), null);
      cleanup();
      // With no sale to lead with, it still says how far off the show is.
      sales = { ...(sales as object), offSale: false };
      assert.match(overview({ state: 'watching' }).getByTestId('sale-card').textContent!, /^Your watch8 days to goOfficial booking$/);
      cleanup();
      const off = overview({ state: 'watching', ticketStatus: 'cancelled' });
      assert.ok(off.getByTestId('watch-card'));
      assert.equal(off.queryByTestId('sale-card'), null);
    } finally {
      sales = null;
    }
  });

  it('shows the plan for the evening on show day, and where it came from', () => {
    const view = overview(
      {
        plan: { doors: '18:30', ends: null, entrance: 'North gate', entryNotes: 'Clear bags only', updatedAt: '2027-02-21T01:34:00.000Z' },
        listing: { source: 'ticketmaster', checkedAt: '2027-02-20T13:00:00.000Z' },
      },
      evening,
    );
    const card = view.getByTestId('evening-card').textContent!;
    assert.match(card, /Doors6:30 PM PTEntranceNorth gate/);
    assert.match(card, /Your scheduleEdited by you · 5:34 PM PT/);
    assert.match(card, /Start: Ticketmaster · Checked 5 AM PT/);
    assert.equal(view.queryByTestId('add-plan'), null);
    assert.match(view.getByTestId('directions').getAttribute('href')!, /^https:\/\/www\.google\.com\/maps\/dir\//);
  });

  const INFO = {
    headliner: 'Golden Hour', production_name: null, venue_name: null, venue_city: null, date: null, time: null, link: null,
    kind: 'info' as const, instructions: ['Clear bags only'],
  };
  const SALE = { ...INFO, kind: 'sale' as const, program: 'Member presale', hasCode: true, opens: { date: '2027-02-14', time: '10:00', zone: 'PT' }, closes: null };

  it('has the street, the curfew and the rules, each with who says so', () => {
    const view = overview(
      {
        venueInfo: {
          address: '2001 Gayley Rd',
          curfew: '23:00',
          rules: { text: 'Clear bags only', full: 'Clear bags only.\nCurfew 11 PM.', from: 'email', checkedAt: '2027-02-21T01:34:00.000Z' },
        },
        news: [{ id: 'n1', savedAt: '2027-02-21T01:34:00.000Z', update: INFO }],
      },
      evening,
    );
    const card = view.getByTestId('evening-card').textContent!;
    assert.match(card, /2001 Gayley Rd · Berkeley/);
    assert.match(card, /Curfew11 PM PT/);
    assert.match(card, /Clear bags only\. From the venue's email\./);
    assert.match(card, /Rules: Venue email · Saved 5:34 PM PT/);
    assert.equal(view.getByTestId('venue-email').getAttribute('href'), '/add/news/n1');
    assert.equal(view.queryByTestId('news-row'), null);
  });

  it('asks for the venue email only while doors are unknown, and checks the ticket until the start', () => {
    const noDoors = { clock: { ...show.clock!, doors: null, doorsAt: null }, plan: null };
    const rows = (over: Partial<typeof show>, now = evening) => {
      const view = overview(over, now);
      const seen = ['add-venue-email', 'entry-row'].map((id) => view.queryByTestId(id) !== null);
      view.unmount();
      return seen;
    };
    assert.deepEqual(rows({ ...noDoors, takesVenueEmail: true }), [true, true]);
    assert.deepEqual(rows({ ...noDoors, takesVenueEmail: false }), [false, true]);
    assert.deepEqual(rows({ takesVenueEmail: true }), [false, true]);
    assert.deepEqual(rows({ ...noDoors, takesVenueEmail: true, news: [{ id: 'n1', savedAt: null, update: INFO }] }), [false, true]);
    assert.deepEqual(rows({ takesVenueEmail: true }, evening + 2 * 3_600_000), [false, false]);
  });

  it('dates the venue guide', () => {
    const rules = { text: 'No glass.', full: 'No glass.', from: 'guide' as const, checkedAt: '2027-02-20T13:45:00.000Z' };
    const view = overview({ venueInfo: { address: null, curfew: null, rules } }, evening);
    assert.equal(view.getByTestId('venue-rules').textContent, 'No glass. Venue guide checked 5:45 AM PT.');
    assert.match(view.getByTestId('evening-card').textContent!, /Greek Theatre · Berkeley, CA/);
  });

  it('keeps a presale and a message in reach before the night', () => {
    const news = [
      { id: 'n1', savedAt: null, update: SALE },
      { id: 'n2', savedAt: null, update: INFO },
    ];
    const rows = overview({ state: 'watching', news }).getAllByTestId('news-row');
    assert.deepEqual(rows.map((row) => row.textContent), ['PresaleStarts Sun, Feb 14, 2027, 10 AM PT', 'Venue messageClear bags only']);
    assert.equal(rows[0]!.getAttribute('href'), '/add/news/n1');
  });

  it('asks for weather only outdoors, and drops a forecast that has run out', () => {
    forecast = { line: '58° → 46°F · Light rain after 9 PM', validUntil: new Date(evening + 60_000).toISOString(), legalUrl: 'https://weatherkit.apple.com/legal-attribution.html' };
    forecastAsked.length = 0;
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    assert.equal(overview({}, evening).queryByTestId('forecast-card'), null);
    assert.ok(forecastAsked.length > 0 && !forecastAsked.includes(true));
    cleanup();
    const outdoors = { venue: { ...show.venue, outdoorSource: 'https://greek.test/about' } };
    const card = overview(outdoors, evening).getByTestId('forecast-card');
    assert.match(card.textContent!, /58° → 46°F · Light rain after 9 PM/);
    assert.match(card.textContent!, /Apple Weather · Legal/);
    cleanup();
    assert.equal(overview(outdoors, evening + 60_000).queryByTestId('forecast-card'), null);
    forecast = null;
  });

  it('makes nothing up when it knows nothing about the evening', () => {
    let asked = 0;
    const view = overview({ clock: { ...clock, start: null, startsAt: null, doors: null, doorsAt: null } }, evening, { onEditPlan: () => { asked += 1; } });
    assert.match(view.getByTestId('evening-card').textContent!, /Entry details pendingNo times confirmed yet/);
    fireEvent.click(view.getByTestId('add-plan'));
    assert.equal(asked, 1);
  });

  it('looks back once it is over', () => {
    const view = overview({ state: 'past' }, weekBefore, { songs: ['One', 'Two', 'Three', 'Four'] });
    assert.match(view.getByTestId('setlist-preview').textContent!, /1\. One · 2\. Two · 3\. ThreeSee all songs/);
    assert.match(view.getByTestId('visit-card').textContent!, /Paid\$120\.00$/);
    assert.equal(view.queryByTestId('add-to-calendar'), null);
  });

  it('offers a memory for a show that was seen, and shows its first photo', () => {
    let asked = 0;
    const view = overview({ state: 'past' }, weekBefore, {
      note: 'Best encore.',
      photo: { id: 'a1', urls: { card: '/p.jpg' } },
      onEditAttendance: () => { asked += 1; },
    });
    assert.match(view.getByTestId('after-card').textContent!, /^AttendedChange attendanceBest encore\.Add a memory$/);
    assert.equal(view.getByTestId('add-memory').getAttribute('href'), '/shows/s1/memory');
    assert.ok(view.getByRole('link', { name: 'Photos and videos' }));
    fireEvent.click(view.getByTestId('attendance-change'));
    assert.equal(asked, 1);
  });

  it('a show they missed or sold says so and asks for no memory', () => {
    for (const [attendance, word] of [['missed', /^Missed/], ['sold', /^Sold/]] as const) {
      const view = overview({ state: 'past', attendance });
      assert.match(view.getByTestId('after-card').textContent!, word);
      assert.equal(view.queryByTestId('add-memory'), null);
      cleanup();
    }
  });

  it('a cancelled show is not called Attended once its night is over', () => {
    const view = overview({ state: 'past', ticketStatus: 'cancelled' });
    assert.match(view.getByTestId('after-card').textContent ?? '', /^Cancelled/);
  });

  it('a cancelled show keeps the seat and drops the calendar', () => {
    const view = overview({ ticketStatus: 'cancelled' });
    assert.match(view.getByTestId('ticket-card').textContent!, /SeatSec C/);
    assert.equal(view.queryByTestId('edit-ticket'), null);
    assert.equal(view.queryByTestId('add-to-calendar'), null);
  });

  it('asks about the delivery on the ticket, and has one calendar row', () => {
    schedule = { change: null, refund: null, conflict: null, hasPhone: true, delivery: { date: null, label: 'Waiting for delivery?', lastDay: null }, calendar: { label: 'See it in your own calendar app' } };
    try {
      const view = overview({});
      assert.match(view.getByTestId('ticket-card').textContent!, /Waiting for delivery\?$/);
      assert.equal(view.getByTestId('private-calendar-row').getAttribute('href'), '/shows/s1/calendar');
      assert.equal(view.queryByTestId('add-to-calendar'), null);
    } finally {
      schedule = null;
    }
  });
});

function MenuHarness({ toggles, state = 'watching' }: { toggles: string[]; state?: string }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<'sold_out' | 'cancelled' | null>(null);
  return (
    <>
      <button data-testid="more" onClick={() => setOpen(true)} />
      {open && (
        <ShowMenu
          show={{ ...show, state, ticketStatus: status }}
          artist={null}
          over={false}
          onClose={() => setOpen(false)}
          onTicketStatus={(next) => {
            toggles.push(next);
            setStatus((current) => (current === next ? null : next));
          }}
          onDelete={() => setConfirming(true)}
        />
      )}
      {confirming && (
        <DeleteShowConfirmModal showName="Golden Hour" deleting={false} onConfirm={() => {}} onCancel={() => setConfirming(false)} />
      )}
    </>
  );
}

describe('ShowMenu', () => {
  it('Delete leaves focus on Cancel in the confirm', async () => {
    const view = render(<MenuHarness toggles={[]} />);
    view.getByTestId('more').focus();
    fireEvent.click(view.getByTestId('more'));
    await act(async () => {
      fireEvent.click(view.getByTestId('action-delete-show'));
    });
    assert.equal(document.activeElement, view.getByTestId('delete-show-cancel'));
  });

  it('sold out closes the menu and flips its label', () => {
    const toggles: string[] = [];
    const view = render(<MenuHarness toggles={toggles} />);
    fireEvent.click(view.getByTestId('more'));
    fireEvent.click(view.getByTestId('action-mark-sold-out'));
    assert.equal(view.queryByRole('dialog'), null);
    fireEvent.click(view.getByTestId('more'));
    assert.equal(view.getByTestId('action-mark-sold-out').textContent, 'Clear sold out');
    assert.deepEqual(toggles, ['sold_out']);
  });

  it("doesn't ask someone with a ticket whether it is sold out", () => {
    const view = render(<MenuHarness toggles={[]} state="ticketed" />);
    fireEvent.click(view.getByTestId('more'));
    assert.equal(view.queryByTestId('action-mark-sold-out'), null);
    assert.ok(view.getByTestId('action-mark-cancelled'));
  });
});
