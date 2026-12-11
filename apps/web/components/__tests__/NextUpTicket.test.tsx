/**
 * The Next up ticket on Home: keeps the `hero-card` hooks, links the
 * headliner, support and venue, and puts the countdown on the stub.
 */
import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { NextUpShow } from '../home/NextUpTicket';

const pushed: string[] = [];
mock.module('next/navigation', {
  namedExports: {
    useRouter: () => ({ push: (h: string) => pushed.push(h), back: () => {}, replace: () => {} }),
  },
});

let Mod: typeof import('../home/NextUpTicket');
before(async () => {
  Mod = await import('../home/NextUpTicket');
});
beforeEach(() => {
  cleanup();
  pushed.length = 0;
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
  hasTix: true,
};

describe('NextUpTicket', () => {
  it('renders chips, links and the stub countdown', () => {
    const { getByTestId, getByText } = render(<Mod.NextUpTicket show={base} />);
    const card = getByTestId('hero-card');
    assert.equal(card.getAttribute('data-show-id'), 'show-1');
    assert.ok(getByText('Next up'));
    assert.ok(getByText('Comedy'));
    assert.ok(getByText('Ticketed'));
    assert.equal(getByText('Jeff Arcuri').getAttribute('href'), '/artists/artist-1');
    assert.equal(getByText('Opener One').getAttribute('href'), '/artists/artist-2');
    assert.equal(getByText('Opener Two').tagName, 'SPAN');
    assert.equal(getByText('The Masonic').getAttribute('href'), '/venues/venue-1');
    assert.ok(getByText('Paid · Row G'));
    const stub = card.querySelector('[data-testid="next-up-stub"]')!;
    assert.equal(stub.getAttribute('href'), '/shows/show-1');
    assert.match(stub.textContent ?? '', /45\s*days to go/);
  });

  it('opens the show when the ticket body is clicked', () => {
    const { getByText } = render(<Mod.NextUpTicket show={base} />);
    fireEvent.click(getByText('Sunday, Jan 24'));
    assert.deepEqual(pushed, ['/shows/show-1']);
  });

  it('does not open the show from an inner link', () => {
    const { getByText } = render(<Mod.NextUpTicket show={base} />);
    fireEvent.click(getByText('The Masonic'));
    assert.deepEqual(pushed, []);
  });

  it('renders plain names without ids, Watching, and no photo by default', () => {
    const { getByText, container } = render(
      <Mod.NextUpTicket
        show={{ ...base, headlinerId: undefined, venueId: undefined, seat: '', support: [], hasTix: false }}
      />,
    );
    assert.equal(getByText('Jeff Arcuri').tagName, 'DIV');
    assert.ok(getByText('Watching'));
    assert.ok(getByText('Paid'));
    assert.equal(container.querySelector('.hm-next__photo'), null);
  });

  it('shows the photo slot when the headliner has an image', () => {
    const { container } = render(
      <Mod.NextUpTicket show={{ ...base, headlinerImageUrl: '/google-g.svg' }} />,
    );
    assert.ok(container.querySelector('.hm-next__photo'));
  });
});
