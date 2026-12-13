/**
 * GlobalSearch — the Ticketmaster side of the "Future shows" rows: the
 * per-row Tickets link and the ⌘↵ / Ctrl+↵ shortcut, next to the
 * unchanged Enter-to-add path. tRPC and the router are module-mocked.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

const TICKET_URL = 'https://www.ticketmaster.com/phoenix-brooklyn-ny/event/1C00PHX';

const FUTURE_SHOWS = [
  {
    tmEventId: 'tm-linked',
    title: 'Phoenix',
    date: '2099-03-14',
    kind: 'concert',
    venueName: 'Brooklyn Steel',
    venueCity: 'Brooklyn',
    performers: [],
    ticketUrl: TICKET_URL,
  },
  {
    tmEventId: 'tm-unlinked',
    title: 'Phoenix Rising',
    date: '2099-04-02',
    kind: 'concert',
    venueName: 'Webster Hall',
    venueCity: 'New York',
    performers: [],
    ticketUrl: null,
  },
];

const pushed: string[] = [];
const opened: unknown[][] = [];

mock.module('next/navigation', {
  namedExports: { useRouter: () => ({ push: (href: string) => pushed.push(href) }) },
});

mock.module('@/lib/useDebouncedValue', {
  namedExports: { useDebouncedValue: <T,>(v: T) => v },
});

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      search: {
        global: {
          useQuery: () => ({
            data: { shows: [], performers: [], venues: [] },
            isFetching: false,
          }),
        },
        futureShows: {
          useQuery: (_input: unknown, opts: { enabled: boolean }) => ({
            data: opts.enabled ? FUTURE_SHOWS : undefined,
            isFetching: false,
          }),
        },
      },
    },
  },
});

let Mod: typeof import('../GlobalSearch');
before(async () => {
  Mod = await import('../GlobalSearch');
  window.open = ((...args: unknown[]) => {
    opened.push(args);
    return null;
  }) as typeof window.open;
});

beforeEach(() => {
  cleanup();
  pushed.length = 0;
  opened.length = 0;
});

function openAndSearch() {
  const view = render(<Mod.GlobalSearch />);
  act(() => Mod.openGlobalSearch());
  const input = view.getByTestId('global-search-input');
  fireEvent.change(input, { target: { value: 'phoenix' } });
  return { ...view, input };
}

describe('GlobalSearch future shows on Ticketmaster', () => {
  it('renders a Tickets link only for shows with a primary Ticketmaster URL', () => {
    const { getAllByTestId } = openAndSearch();
    const links = getAllByTestId('global-search-future-show-tickets') as HTMLAnchorElement[];
    assert.equal(links.length, 1);
    assert.equal(links[0]!.href, TICKET_URL);
    assert.equal(links[0]!.target, '_blank');
    assert.equal(links[0]!.rel, 'noopener noreferrer');
    // Mouse-only: screen readers get the row's shortcut instead.
    assert.equal(links[0]!.getAttribute('aria-hidden'), 'true');
    assert.equal(links[0]!.tabIndex, -1);
  });

  it('announces ⌘↵ only on rows that have tickets', () => {
    const { getAllByTestId } = openAndSearch();
    const rows = getAllByTestId('global-search-result-future-show');
    assert.equal(rows[0]!.getAttribute('aria-keyshortcuts'), 'Meta+Enter Control+Enter');
    assert.equal(rows[1]!.getAttribute('aria-keyshortcuts'), null);
  });

  it('keeps Tab inside the dialog when Tickets links are rendered', () => {
    const { input, getByRole } = openAndSearch();
    const close = getByRole('button', { name: 'Close' });
    close.focus();
    fireEvent.keyDown(close, { key: 'Tab' });
    assert.equal(document.activeElement, input);

    input.focus();
    fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, close);
  });

  it('clicking Tickets does not also open the Add form', () => {
    const { getByTestId, queryByTestId } = openAndSearch();
    fireEvent.click(getByTestId('global-search-future-show-tickets'));
    assert.deepEqual(pushed, []);
    assert.equal(queryByTestId('global-search-panel'), null);
  });

  it('⌘↵ on the highlighted show opens Ticketmaster; Enter still adds it', () => {
    const { input, getByTestId } = openAndSearch();
    assert.ok(getByTestId('global-search-tickets-hint'));

    fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
    assert.deepEqual(opened, [[TICKET_URL, '_blank', 'noopener,noreferrer']]);
    assert.deepEqual(pushed, []);

    const again = openAndSearch();
    fireEvent.keyDown(again.input, { key: 'Enter' });
    assert.deepEqual(pushed, ['/add?tmEventId=tm-linked']);
  });

  it('on a row without tickets, Ctrl+↵ opens the row like Enter and the hint hides', () => {
    const { input, queryByTestId } = openAndSearch();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    assert.equal(queryByTestId('global-search-tickets-hint'), null);

    fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
    assert.deepEqual(opened, []);
    assert.deepEqual(pushed, ['/add?tmEventId=tm-unlinked']);
  });
});
