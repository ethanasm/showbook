/**
 * The Next up ticket on Home: keeps the `hero-card` hooks, links the
 * headliner, support and venue, and puts the countdown on the stub.
 */
import { describe, it, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, render } from '@testing-library/react';
import { localIsoDate } from '@showbook/shared';
import type { NextUpShow } from '../home/NextUpTicket';

let Mod: typeof import('../home/NextUpTicket');
before(async () => {
  Mod = await import('../home/NextUpTicket');
});
// After each: a mounted ticket's countdown timer would keep the run alive.
afterEach(() => {
  cleanup();
});

const base: NextUpShow = {
  id: 'show-1',
  headliner: 'Jeff Arcuri',
  headlinerId: 'artist-1',
  support: ['Opener One', 'Opener Two'],
  supportPerformers: [{ id: 'artist-2', name: 'Opener One' }],
  venue: 'The Masonic',
  venueId: 'venue-1',
  city: 'San Francisco, California',
  seat: 'Row G',
  paid: 85,
  kind: 'comedy',
  dateLabel: 'Sunday, Jan 24',
  dateYmd: null,
  countdown: 'in 45 days',
  state: 'ticketed',
};

describe('NextUpTicket', () => {
  it('renders chips, links and the stub countdown', () => {
    const { getByTestId, getByText } = render(<Mod.NextUpTicket show={base} />);
    const card = getByTestId('hero-card');
    assert.equal(card.getAttribute('data-show-id'), 'show-1');
    assert.ok(getByText('Next up'));
    assert.ok(getByText('Comedy'));
    assert.ok(getByText('Have tickets'));
    assert.equal(getByText('Jeff Arcuri').getAttribute('href'), '/artists/artist-1');
    assert.equal(getByText('Opener One').getAttribute('href'), '/artists/artist-2');
    assert.equal(getByText('Opener Two').tagName, 'SPAN');
    assert.equal(getByText('The Masonic').getAttribute('href'), '/venues/venue-1');
    assert.ok(getByText('$85'));
    assert.ok(getByText('Paid · Row G'));
    assert.equal(card.textContent?.includes('Doors'), false);
    const stub = card.querySelector('[data-testid="next-up-stub"]')!;
    assert.match(stub.textContent ?? '', /45\s*days to go/);
  });

  it('opens the show through one full-ticket link, first in tab order', () => {
    const { getByTestId } = render(<Mod.NextUpTicket show={base} />);
    const links = Array.from(getByTestId('hero-card').querySelectorAll('a'));
    const show = links.filter((a) => a.getAttribute('href') === '/shows/show-1');
    assert.equal(show.length, 1);
    assert.equal(links[0], show[0]);
    assert.ok(show[0].classList.contains('hm-stretch'));
    assert.match(show[0].getAttribute('aria-label') ?? '', /^Jeff Arcuri, Sunday, Jan 24, 45 days to go$/);
  });

  it('the headliner is the heading', () => {
    const { getByRole } = render(<Mod.NextUpTicket show={base} />);
    assert.equal(getByRole('heading', { level: 2 }).textContent, 'Jeff Arcuri');
  });

  it('formats cents and hides price and seat until there is a ticket', () => {
    const { getByText, queryByText, rerender } = render(
      <Mod.NextUpTicket show={{ ...base, paid: 45.5 }} />,
    );
    assert.ok(getByText('$45.50'));
    rerender(<Mod.NextUpTicket show={{ ...base, paid: 0 }} />);
    assert.ok(getByText('Row G'));
    assert.ok(getByText('Seat'));
    assert.equal(queryByText(/Paid/), null);
    rerender(<Mod.NextUpTicket show={{ ...base, state: 'watching' }} />);
    assert.equal(queryByText(/Paid/), null);
    assert.equal(queryByText('Row G'), null);
  });

  it('formatPaid', () => {
    assert.equal(Mod.formatPaid(85), '$85');
    assert.equal(Mod.formatPaid(45.5), '$45.50');
    assert.equal(Mod.formatPaid(1250), '$1,250');
  });

  it('renders plain names without ids, Watching, and no photo by default', () => {
    const { getByText, container } = render(
      <Mod.NextUpTicket
        show={{ ...base, headlinerId: undefined, venueId: undefined, seat: '', support: [], state: 'watching' }}
      />,
    );
    assert.equal(getByText('Jeff Arcuri').tagName, 'H2');
    assert.ok(getByText('Watching'));
    assert.equal(container.querySelector('.hm-next__photo'), null);
  });

  it('shows the photo slot when the headliner has an image', () => {
    const { container } = render(
      <Mod.NextUpTicket show={{ ...base, headlinerImageUrl: '/google-g.svg' }} />,
    );
    assert.ok(container.querySelector('.hm-next__photo'));
  });

  it('says a festival is under way instead of counting down to its first day', () => {
    const day = (offset: number) => localIsoDate(new Date(Date.now() + offset * 86_400_000));
    const { getByTestId } = render(
      <Mod.NextUpTicket show={{ ...base, kind: 'festival', dateYmd: day(-1), endDate: day(1) }} />,
    );
    assert.match(getByTestId('next-up-stub').textContent ?? '', /Now\s*under way/);
  });
});
