import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  BackLink,
  CatalogHead,
  CatalogPhoto,
  CatalogSearch,
  DetailSection,
  EmptyNote,
  FollowPill,
  RowRename,
  SortBar,
  SortButton,
  StatCards,
  Truncated,
} from '../catalog/CatalogParts';
import { DetailHero } from '../catalog/DetailHero';
import { AnnouncementRow, HistoryRow, type HistoryRowShow } from '../catalog/DetailRows';
import { FollowButton } from '../FollowButton';
import { formatRelative } from '../ScrapeConfigSection';

afterEach(() => cleanup());

describe('CatalogHead and CatalogSearch', () => {
  it('renders the eyebrow and the page h1', () => {
    const { getByRole, getByText } = render(<CatalogHead eyebrow="Places" title="Venues" />);
    assert.equal(getByRole('heading', { level: 1 }).textContent, 'Venues');
    assert.ok(getByText('Places'));
  });

  it('labels the search box and reports changes', () => {
    const seen: string[] = [];
    const { getByRole } = render(
      <CatalogSearch value="" onChange={(v) => seen.push(v)} label="Filter venues" />,
    );
    const box = getByRole('searchbox', { name: 'Filter venues' });
    assert.equal(box.getAttribute('placeholder'), 'Filter venues');
    fireEvent.change(box, { target: { value: 'Brook' } });
    assert.deepEqual(seen, ['Brook']);
  });
});

describe('SortButton and SortBar', () => {
  it('marks only the active field with its direction', () => {
    const toggled: string[] = [];
    const { getByTestId } = render(
      <SortBar
        fields={[
          ['name', 'Name'],
          ['past', 'Past'],
        ]}
        sort={{ field: 'past', dir: 'desc' }}
        onToggle={(f) => toggled.push(f)}
      />,
    );
    const past = getByTestId('sort-header-past');
    const name = getByTestId('sort-header-name');
    assert.equal(past.getAttribute('data-sort-active'), 'desc');
    assert.match(past.textContent ?? '', /sorted descending/);
    assert.equal(name.getAttribute('data-sort-active'), null);
    fireEvent.click(name);
    assert.deepEqual(toggled, ['name']);
  });

  it('says ascending when sorted up', () => {
    const { getByRole } = render(
      <SortButton field="city" label="City" sort={{ field: 'city', dir: 'asc' }} onToggle={() => {}} />,
    );
    assert.match(getByRole('button').textContent ?? '', /sorted ascending/);
  });
});

describe('CatalogPhoto', () => {
  it('adds the round and hero modifiers', () => {
    const { container, rerender } = render(
      <CatalogPhoto src={null} name="Brooklyn Steel" kind="venue" />,
    );
    assert.equal((container.firstChild as HTMLElement).className, 'cat-photo');
    rerender(<CatalogPhoto src={null} name="Radiohead" kind="artists" round hero />);
    assert.equal(
      (container.firstChild as HTMLElement).className,
      'cat-photo cat-photo--round cat-photo--hero',
    );
  });
});

describe('CatalogPhoto credit', () => {
  const google = {
    source: 'google' as const,
    author: 'Ana Ruiz',
    authorUrl: 'https://maps.google.com/maps/contrib/1',
    license: null,
    licenseUrl: null,
    sourceUrl: 'https://www.google.com/maps/place//photo',
  };

  it('names the photographer and links Google Maps, until the photo fails', () => {
    const { container, getByRole, queryByTestId } = render(
      <CatalogPhoto src="/api/venue-photo/v1" name="Brooklyn Steel" kind="venue" hero credit={google} />,
    );
    assert.equal(getByRole('link', { name: 'Ana Ruiz' }).getAttribute('href'), google.authorUrl);
    assert.equal(getByRole('link', { name: 'Google Maps' }).getAttribute('href'), google.sourceUrl);
    fireEvent.error(container.querySelector('img')!);
    assert.equal(queryByTestId('photo-credit'), null);
    // A second <img> would ask for the paid photo again.
    assert.equal(container.querySelector('img'), null);
  });

  it('keeps the same photo when its credit arrives later', async () => {
    let loads = 0;
    const photo = (credit: typeof google | null) => (
      <CatalogPhoto src="/api/venue-photo/v1" name="X" kind="venue" credit={credit} onLoaded={() => loads++} />
    );
    const { container, rerender, getByTestId } = render(photo(null));
    const image = container.querySelector('img')!;
    fireEvent.load(image);
    await waitFor(() => assert.equal(loads, 1));
    rerender(photo(google));
    assert.equal(container.querySelector('img'), image);
    assert.ok(getByTestId('photo-credit'));
  });

  it('names author, license and source of a Commons photo, and says it was cropped', () => {
    const { getByTestId, getByRole } = render(
      <CatalogPhoto
        src="/api/performer-photo/p1"
        name="Radiohead"
        kind="artists"
        credit={{
          source: 'commons',
          author: 'Jane',
          authorUrl: null,
          license: 'CC BY-SA 4.0',
          licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
          sourceUrl: 'https://commons.wikimedia.org/wiki/File:A.jpg',
        }}
      />,
    );
    assert.equal(
      getByTestId('photo-credit').textContent,
      'Photo: Jane (cropped), CC BY-SA 4.0, Wikimedia Commons',
    );
    assert.ok(getByRole('link', { name: 'CC BY-SA 4.0' }));
  });

  it('prints nothing without a photo or a credit', () => {
    const { queryByTestId, rerender } = render(
      <CatalogPhoto src={null} name="X" kind="venue" credit={google} />,
    );
    assert.equal(queryByTestId('photo-credit'), null);
    rerender(<CatalogPhoto src="/api/venue-photo/v1" name="X" kind="venue" credit={null} />);
    assert.equal(queryByTestId('photo-credit'), null);
  });
});

describe('RowRename', () => {
  it('commits a changed, trimmed name on Enter, once', () => {
    const commits: string[] = [];
    let cancels = 0;
    const { getByRole } = render(
      <RowRename
        initial="MSG"
        label="Rename venue"
        onCommit={(n) => commits.push(n)}
        onCancel={() => cancels++}
      />,
    );
    const input = getByRole('textbox', { name: 'Rename venue' });
    assert.equal(document.activeElement, input);
    fireEvent.change(input, { target: { value: '  The Garden  ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    assert.deepEqual(commits, ['The Garden']);
    assert.equal(cancels, 0);
  });

  it('cancels on Escape, and when the name is unchanged or empty', () => {
    const commits: string[] = [];
    let cancels = 0;
    const props = {
      initial: 'MSG',
      label: 'Rename',
      onCommit: (n: string) => commits.push(n),
      onCancel: () => cancels++,
    };
    const first = render(<RowRename {...props} />);
    fireEvent.change(first.getByRole('textbox'), { target: { value: 'Other' } });
    fireEvent.keyDown(first.getByRole('textbox'), { key: 'Escape' });
    first.unmount();

    const second = render(<RowRename {...props} />);
    fireEvent.blur(second.getByRole('textbox'));
    second.unmount();

    const third = render(<RowRename {...props} />);
    fireEvent.change(third.getByRole('textbox'), { target: { value: '   ' } });
    fireEvent.keyDown(third.getByRole('textbox'), { key: 'Enter' });

    assert.deepEqual(commits, []);
    assert.equal(cancels, 3);
  });

  it('hands focus to the row link after Enter or Escape', async () => {
    function Row() {
      const [editing, setEditing] = useState(true);
      return (
        <div className="cat-row">
          {editing ? (
            <RowRename
              initial="MSG"
              label="Rename"
              onCommit={() => setEditing(false)}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <a href="#v1">MSG</a>
          )}
        </div>
      );
    }
    const { getByRole } = render(<Row />);
    fireEvent.keyDown(getByRole('textbox'), { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(document.activeElement, getByRole('link', { name: 'MSG' }));
  });
});

describe('FollowPill', () => {
  it('shows the state, names the artist and stops the row link', () => {
    let toggles = 0;
    let bubbled = 0;
    const { getByTestId, rerender } = render(
      <div onClick={() => bubbled++}>
        <FollowPill name="Radiohead" isFollowed={false} onToggle={() => toggles++} testId="pill" />
      </div>,
    );
    const pill = getByTestId('pill');
    assert.equal(pill.textContent, 'Follow');
    assert.equal(pill.getAttribute('aria-label'), 'Follow Radiohead');
    assert.equal(pill.getAttribute('aria-pressed'), 'false');
    fireEvent.click(pill);
    assert.equal(toggles, 1);
    assert.equal(bubbled, 0);

    rerender(
      <div>
        <FollowPill name="Radiohead" isFollowed pending onToggle={() => {}} testId="pill" />
      </div>,
    );
    assert.equal(getByTestId('pill').textContent, 'Following');
    assert.equal(getByTestId('pill').getAttribute('aria-label'), 'Following Radiohead');
    assert.equal(getByTestId('pill').getAttribute('aria-pressed'), 'true');
    assert.equal((getByTestId('pill') as HTMLButtonElement).disabled, true);
  });
});

describe('detail pieces', () => {
  it('BackLink links back', () => {
    const { getByRole } = render(<BackLink href="/venues">Venues</BackLink>);
    assert.equal(getByRole('link', { name: 'Venues' }).getAttribute('href'), '/venues');
  });

  it('StatCards renders each stat and marks upcoming ones', () => {
    const { getByText } = render(
      <StatCards
        stats={[
          { label: 'Your visits', value: 3 },
          { label: 'Upcoming', value: 2, upcoming: true },
        ]}
      />,
    );
    assert.equal(getByText('3').className, 'cat-stat__value');
    assert.equal(getByText('2').className, 'cat-stat__value cat-stat__value--up');
  });

  it('DetailSection shows an h2 with optional count and note', () => {
    const { getByRole, getByText, getByTestId, rerender } = render(
      <DetailSection title="Your shows" count={3} note="Newest first" testId="sec">
        <EmptyNote>Nothing yet</EmptyNote>
      </DetailSection>,
    );
    assert.equal(getByRole('heading', { level: 2 }).textContent, 'Your shows 3');
    assert.ok(getByText('Newest first'));
    assert.ok(getByTestId('sec'));
    assert.ok(getByText('Nothing yet'));
    rerender(<DetailSection title="Upcoming">x</DetailSection>);
    assert.equal(getByRole('heading', { level: 2 }).textContent, 'Upcoming');
  });

  it('Truncated toggles between the first items and all of them', () => {
    const items = ['a', 'b', 'c'];
    const { getByRole, queryByText } = render(
      <Truncated
        items={items}
        limit={2}
        render={(i) => <span key={i}>{i}</span>}
        moreLabel={(n) => `Show all ${n}`}
      />,
    );
    assert.equal(queryByText('c'), null);
    const more = getByRole('button', { name: 'Show all 3' });
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    fireEvent.click(more);
    assert.ok(queryByText('c'));
    assert.equal(getByRole('button', { name: 'Show fewer' }).getAttribute('aria-expanded'), 'true');
  });

  it('Truncated has no toggle when everything fits', () => {
    const { queryByRole } = render(
      <Truncated items={['a']} limit={2} render={(i) => <span key={i}>{i}</span>} moreLabel={() => 'More'} />,
    );
    assert.equal(queryByRole('button'), null);
  });
});

describe('DetailHero', () => {
  function hero(onRename: (n: string) => void) {
    return render(
      <DetailHero
        photo={<span />}
        eyebrow="Venue"
        name="Brooklyn Steel"
        onRename={onRename}
        actions={<button type="button">Follow</button>}
      >
        <p>Brooklyn, NY</p>
      </DetailHero>,
    );
  }

  it('renames from the Rename button and returns focus to it', () => {
    const names: string[] = [];
    const { getByRole, queryByRole } = hero((n) => names.push(n));
    assert.equal(getByRole('heading', { level: 1 }).textContent, 'Brooklyn Steel');
    fireEvent.click(getByRole('button', { name: 'Rename Brooklyn Steel' }));
    const input = getByRole('textbox', { name: 'Name' });
    assert.equal(document.activeElement, input);
    // The page keeps its h1 while editing.
    assert.equal(getByRole('heading', { level: 1 }).textContent, 'Brooklyn Steel');
    fireEvent.change(input, { target: { value: ' Steel ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    assert.deepEqual(names, ['Steel']);
    assert.equal(queryByRole('textbox'), null);
    assert.equal(document.activeElement, getByRole('button', { name: 'Rename Brooklyn Steel' }));
  });

  it('edits on double-click and discards on Escape', () => {
    const names: string[] = [];
    const { getByRole, queryByRole } = hero((n) => names.push(n));
    fireEvent.doubleClick(getByRole('heading', { level: 1 }));
    const input = getByRole('textbox', { name: 'Name' });
    fireEvent.change(input, { target: { value: 'Other' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    // The blur that follows the unmount must not save the draft.
    fireEvent.blur(input);
    assert.equal(queryByRole('textbox'), null);
    assert.deepEqual(names, []);
    assert.equal(document.activeElement, getByRole('button', { name: 'Rename Brooklyn Steel' }));
  });

  it('leaves focus where a blur sent it', () => {
    const { getByRole } = hero(() => {});
    fireEvent.click(getByRole('button', { name: 'Rename Brooklyn Steel' }));
    const follow = getByRole('button', { name: 'Follow' });
    follow.focus();
    fireEvent.blur(getByRole('textbox', { name: 'Name' }));
    assert.equal(document.activeElement, follow);
  });

  it('saves on blur but not when the name is unchanged', () => {
    const names: string[] = [];
    const { getByRole } = hero((n) => names.push(n));
    fireEvent.click(getByRole('button', { name: 'Rename Brooklyn Steel' }));
    fireEvent.blur(getByRole('textbox', { name: 'Name' }));
    assert.deepEqual(names, []);
    fireEvent.click(getByRole('button', { name: 'Rename Brooklyn Steel' }));
    fireEvent.change(getByRole('textbox', { name: 'Name' }), { target: { value: 'New' } });
    fireEvent.blur(getByRole('textbox', { name: 'Name' }));
    assert.deepEqual(names, ['New']);
  });
});

describe('HistoryRow', () => {
  const show: HistoryRowShow = {
    id: 's1',
    kind: 'festival',
    state: 'ticketed',
    date: '2024-08-07',
    endDate: '2024-08-09',
    seat: 'GA',
    pricePaid: '150',
    ticketCount: 2,
    title: 'Governors Ball',
    venue: { id: 'v1', name: 'Randalls Island Park', city: 'New York' },
  };

  it('links the show and venue and lists the facts', () => {
    const { getByRole, getByText } = render(<HistoryRow show={show} />);
    assert.equal(getByRole('link', { name: 'Governors Ball' }).getAttribute('href'), '/shows/s1');
    assert.equal(
      getByRole('link', { name: 'Randalls Island Park, New York' }).getAttribute('href'),
      '/venues/v1',
    );
    assert.ok(getByText('Festival, Aug 7 to Aug 9, 2024'));
    assert.ok(getByText('GA'));
    assert.ok(getByText('$150 ($75/ea)'));
    assert.ok(getByText('Have tickets'));
  });

  it('names a stage that has no page here without a link', () => {
    const { getByText } = render(<HistoryRow show={{ ...show, venue: { name: 'Creativity Theater', city: 'San Francisco' } }} />);
    assert.ok(!getByText('Creativity Theater, San Francisco').closest('a'));
  });

  it('leaves out what it does not know and wraps in a menu when given items', () => {
    const bare: HistoryRowShow = {
      ...show,
      kind: 'mystery',
      state: 'past',
      seat: null,
      pricePaid: null,
      venue: null,
    };
    const { queryByText, getByTestId, rerender, container } = render(<HistoryRow show={bare} />);
    assert.equal(queryByText('Have tickets'), null);
    assert.equal(container.querySelectorAll('a').length, 1);
    assert.ok(getByTestId('history-row'));
    rerender(<HistoryRow show={bare} menu={[{ label: 'Edit show', onSelect: () => {} }]} />);
    assert.ok(container.querySelector('.dbk-rm'));
  });

  it('links the rest of the bill and names the tour', () => {
    const { getByRole, getByText, getByTestId } = render(
      <HistoryRow
        show={{
          ...show,
          tourName: 'Summer Tour',
          lineup: {
            shown: [
              { id: 'p2', name: 'Big Thief' },
              { id: 'p3', name: 'Wednesday' },
            ],
            more: 4,
          },
        }}
      />,
    );
    assert.equal(getByRole('link', { name: 'Big Thief' }).getAttribute('href'), '/artists/p2');
    assert.equal(getByRole('link', { name: 'Wednesday' }).getAttribute('href'), '/artists/p3');
    assert.equal(getByTestId('history-lineup').textContent, 'With Big Thief, Wednesday and 4 more');
    assert.ok(getByText('Festival, Aug 7 to Aug 9, 2024, Summer Tour'));
  });

  it('shows no lineup line for an empty bill', () => {
    const { queryByTestId } = render(
      <HistoryRow show={{ ...show, lineup: { shown: [], more: 0 } }} />,
    );
    assert.equal(queryByTestId('history-lineup'), null);
  });

  it('tags watching shows', () => {
    const { getByText } = render(<HistoryRow show={{ ...show, state: 'watching' }} />);
    assert.ok(getByText('Watching'));
  });
});

describe('AnnouncementRow', () => {
  const base = {
    id: 'a1',
    kind: 'concert',
    headliner: 'Bon Iver',
    headlinerPerformerId: 'p1',
    support: ['Big Thief'],
    productionName: null,
    showDate: '2026-12-28',
    onSaleStatus: 'on_sale',
    onSaleDate: '2026-11-01T15:00:00Z',
    venue: { id: 'v1', name: 'MSG', city: 'New York', stateRegion: 'NY' },
  };

  it('links the headliner and venue, with support and on-sale status', () => {
    const { getByRole, getByText, getByTestId } = render(<AnnouncementRow a={base} testId="ann" />);
    assert.equal(getByRole('link', { name: 'Bon Iver' }).getAttribute('href'), '/artists/p1');
    assert.equal(getByRole('link', { name: /MSG/ }).getAttribute('href'), '/venues/v1');
    assert.ok(getByText('Concert, with Big Thief'));
    assert.ok(getByText(/On sale Nov/));
    assert.ok(getByText('On sale'));
    assert.ok(getByTestId('ann'));
  });

  it('shows a run as its range, on today once it has opened', () => {
    const day = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return d;
    };
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const { getByText, container } = render(
      <AnnouncementRow
        a={{
          ...base,
          kind: 'theatre',
          headliner: 'Rent',
          support: null,
          showDate: iso(day(-18)),
          runStartDate: iso(day(-18)),
          runEndDate: iso(day(39)),
        }}
      />,
    );
    assert.ok(getByText(`Theatre, ${short(day(-18))} – ${short(day(39))}`));
    assert.match(container.textContent ?? '', new RegExp(`(?<!\\d)${day(0).getDate()}(?!\\d)`));
  });

  it('falls back to plain text without ids and prefers the production name', () => {
    const { queryAllByRole, getByText } = render(
      <AnnouncementRow
        a={{
          ...base,
          kind: 'theatre',
          productionName: 'Hamilton',
          headlinerPerformerId: null,
          onSaleDate: null,
          onSaleStatus: 'sold_out',
          venue: { id: null, name: 'Richard Rodgers', city: null, stateRegion: null },
        }}
      />,
    );
    assert.equal(queryAllByRole('link').length, 0);
    assert.ok(getByText('Hamilton'));
    assert.ok(getByText('Sold out'));
    assert.ok(getByText('Richard Rodgers'));
  });

  it('renders without a venue', () => {
    const { queryAllByRole } = render(<AnnouncementRow a={{ ...base, venue: undefined }} />);
    assert.equal(queryAllByRole('link').length, 1);
  });
});

describe('FollowButton', () => {
  it('is a soft Follow button that becomes ink Following', () => {
    let toggles = 0;
    const { getByRole, rerender } = render(
      <FollowButton isFollowed={false} isLoading={false} onToggle={() => toggles++} />,
    );
    const btn = getByRole('button', { name: 'Follow' });
    assert.equal(btn.hasAttribute('aria-pressed'), false);
    assert.match(btn.className, /dbk-btn--soft/);
    fireEvent.click(btn);
    assert.equal(toggles, 1);
    rerender(<FollowButton isFollowed isLoading onToggle={() => {}} />);
    const on = getByRole('button', { name: 'Following' });
    assert.match(on.className, /dbk-btn--ink/);
    assert.equal((on as HTMLButtonElement).disabled, true);
  });
});

describe('formatRelative', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  it('reads naturally across ranges', () => {
    assert.equal(formatRelative(null, now), 'never');
    assert.equal(formatRelative(new Date(now - 30_000), now), 'just now');
    assert.equal(formatRelative(new Date(now - 60_000), now), '1 min ago');
    assert.equal(formatRelative(new Date(now - 5 * 60_000), now), '5 mins ago');
    assert.equal(formatRelative(new Date(now - 60 * 60_000), now), '1 hour ago');
    assert.equal(formatRelative(new Date(now - 3 * 3600_000).toISOString(), now), '3 hours ago');
    assert.equal(formatRelative(new Date(now - 72 * 3600_000), now), '3 days ago');
  });
});
