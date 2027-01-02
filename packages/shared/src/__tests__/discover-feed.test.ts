/**
 * Tests for the one-feed Discover model web and mobile share: unioning the
 * venue / artist / region / digest queries, and the Venue, Artist and Region
 * menus over the result.
 */

import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_SELECTION,
  activeFilterCount,
  applySelection,
  buildDiscoverFeed,
  cutoffNote,
  describeSelection,
  effectiveShowDate,
  facetChipLabel,
  facetCounts,
  feedCutoff,
  isEmptySelection,
  isTicketmasterUrl,
  keepFollowed,
  localToday,
  matchesSelection,
  reasonsForSelection,
  regionLabels,
  regionCutoffs,
  regionsByAnnouncement,
  regionsOf,
  runDates,
  selectionCutoff,
  selectionFromParams,
  selectionSummary,
  sortFacetOptions,
  toggleFacetId,
  writeSelectionParams,
  type DiscoverSelection,
  type FeedCutoffs,
  type FeedReason,
} from '../discover-feed';

const TODAY = '2026-12-09';

type Row = { id: string; showDate: string; reason?: string; onSaleSoon?: boolean };
const row = (id: string, showDate: string, extra: Partial<Row> = {}): Row => ({
  id,
  showDate,
  ...extra,
});

test('dedupes by id and collects every reason in venue → artist → region order', () => {
  const shared = row('a', '2026-12-20');
  const feed = buildDiscoverFeed(
    { region: [shared], artist: [shared], venue: [shared] },
    TODAY,
  );
  assert.equal(feed.length, 1);
  assert.deepEqual(feed[0]!.reasons, ['venue', 'artist', 'region']);
  assert.equal(feed[0]!.isNew, false);
});

test('sorts soonest first, ties broken by id', () => {
  const feed = buildDiscoverFeed(
    {
      venue: [row('b', '2026-12-20'), row('c', '2027-01-02')],
      region: [row('a', '2026-12-20'), row('d', '2026-12-10')],
    },
    TODAY,
  );
  assert.deepEqual(feed.map((r) => r.id), ['d', 'a', 'b', 'c']);
});

test('an in-progress run sorts with today, not by its past first night (#697)', () => {
  // Hamilton opened three days ago and is still running; a show tomorrow
  // must not sort after it, and the run must not pin above today's shows.
  const feed = buildDiscoverFeed(
    {
      venue: [
        row('tomorrow', '2026-12-10'),
        row('run', '2026-12-06'),
        row('today', '2026-12-09'),
      ],
    },
    TODAY,
  );
  assert.deepEqual(feed.map((r) => r.id), ['run', 'today', 'tomorrow']);
  assert.equal(effectiveShowDate('2026-12-06', TODAY), TODAY);
  assert.equal(effectiveShowDate('2026-12-31', TODAY), '2026-12-31');
});

test('digest rows are marked new and pass onSaleSoon through', () => {
  const feed = buildDiscoverFeed(
    {
      venue: [row('a', '2026-12-20'), row('b', '2026-12-21')],
      digest: [row('a', '2026-12-20', { reason: 'venue', onSaleSoon: true })],
    },
    TODAY,
  );
  const a = feed.find((r) => r.id === 'a')!;
  const b = feed.find((r) => r.id === 'b')!;
  assert.equal(a.isNew, true);
  assert.equal(a.onSaleSoon, true);
  assert.equal(b.isNew, false);
});

test('a digest row missing from the live feeds keeps its snapshot reason', () => {
  const feed = buildDiscoverFeed(
    { digest: [row('x', '2026-12-20', { reason: 'artist' }), row('y', '2026-12-21', { reason: 'mystery' })] },
    TODAY,
  );
  assert.deepEqual(feed.find((r) => r.id === 'x')!.reasons, ['artist']);
  assert.deepEqual(feed.find((r) => r.id === 'y')!.reasons, []);
  assert.ok(feed.every((r) => r.isNew));
});

test('live-feed reasons win over the digest snapshot reason', () => {
  const feed = buildDiscoverFeed(
    {
      venue: [row('a', '2026-12-20')],
      digest: [row('a', '2026-12-20', { reason: 'artist' })],
    },
    TODAY,
  );
  assert.deepEqual(feed[0]!.reasons, ['venue']);
});

test('empty / missing sources yield an empty feed', () => {
  assert.deepEqual(buildDiscoverFeed({}, TODAY), []);
});

test('localToday formats the local calendar date', () => {
  assert.equal(localToday(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
});

test('feedCutoff is the earliest last date among capped sources', () => {
  const venue = [row('v1', '2026-12-12'), row('v2', '2027-01-20')];
  const regionA = [row('r1', '2026-12-15'), row('r2', '2027-03-01')];
  assert.equal(feedCutoff([venue, regionA], TODAY), '2027-01-20');
  assert.equal(feedCutoff([], TODAY), null);
  assert.equal(feedCutoff([[]], TODAY), null);
  // A past first night counts as today, like the sort.
  assert.equal(feedCutoff([[row('run', '2026-11-30')]], TODAY), TODAY);
});

// New York (30 mi) holds Brooklyn (10 mi), as in the e2e seed.
const NYC = { id: 'nyc', latitude: 40.7128, longitude: -74.006, radiusMiles: 30 };
const BKLYN = { id: 'bk', latitude: 40.6782, longitude: -73.9442, radiusMiles: 10 };
const at = (latitude: number | null, longitude: number | null) => ({ venue: { latitude, longitude } });

test('regionsByAnnouncement puts a row in every region that holds its venue', () => {
  const map = regionsByAnnouncement(
    [
      // Irving Plaza: inside both circles. The server files it under the
      // smaller one only; the picker must show it under New York too.
      { id: 'irving', regionId: 'bk', ...at(40.7349, -73.9883) },
      // Randalls Island: New York only.
      { id: 'randalls', regionId: 'nyc', ...at(40.8932, -73.9212) },
      // No coordinates: keeps the server's region.
      { id: 'nocoords', regionId: 'bk', ...at(null, null) },
      { id: 'novenue', regionId: 'nyc' },
      // Nowhere and untagged: left out.
      { id: 'far', regionId: null, ...at(34.05, -118.24) },
    ],
    [NYC, BKLYN],
  );
  assert.deepEqual(map.get('irving'), ['nyc', 'bk']);
  assert.deepEqual(map.get('randalls'), ['nyc']);
  assert.deepEqual(map.get('nocoords'), ['bk']);
  assert.deepEqual(map.get('novenue'), ['nyc']);
  assert.equal(map.has('far'), false);
  assert.equal(regionsByAnnouncement(undefined, [NYC]).size, 0);
});

test('regionsOf prefers the nearby feed, then the row, then nothing', () => {
  const map = new Map([['a', ['nyc', 'bk']]]);
  // An artist row deduped ahead of its nearby twin has no regionId of its own.
  assert.deepEqual(regionsOf({ id: 'a' }, map), ['nyc', 'bk']);
  // A digest-only row keeps the region it was announced under.
  assert.deepEqual(regionsOf({ id: 'x', regionId: 'bk' }, map), ['bk']);
  assert.deepEqual(regionsOf({ id: 'y' }, map), []);
});

test('regionLabels adds the radius only when two regions share a city', () => {
  const labels = regionLabels([
    { id: '1', cityName: 'Los Angeles', radiusMiles: 10 },
    { id: '2', cityName: 'los angeles ', radiusMiles: 50 },
    { id: '3', cityName: 'San Francisco', radiusMiles: 25 },
  ]);
  assert.equal(labels.get('1'), 'Los Angeles · 10 mi');
  assert.equal(labels.get('2'), 'los angeles · 50 mi');
  assert.equal(labels.get('3'), 'San Francisco');
});

// ── Selection ──

const NO_CUTOFFS: FeedCutoffs = { venues: null, artists: null, regions: new Map() };
const sel = (part: Partial<DiscoverSelection>): DiscoverSelection => ({
  ...EMPTY_SELECTION,
  ...part,
});
type Entry = {
  id: string;
  showDate: string;
  reasons: FeedReason[];
  isNew: boolean;
  venue: { id: string };
  headlinerPerformerId: string | null;
  supportPerformerIds: string[] | null;
};
const entry = (id: string, part: Partial<Entry> = {}): Entry => ({
  id,
  showDate: '2026-12-20',
  reasons: [],
  isNew: false,
  venue: { id: 'elsewhere' },
  headlinerPerformerId: null,
  supportPerformerIds: null,
  ...part,
});

// Punch Line and the Fillmore are followed venues in SF; Radiohead is a
// followed artist, on one bill as support.
const ENTRIES = [
  entry('punch1', { venue: { id: 'punch' }, reasons: ['venue', 'region'], isNew: true }),
  entry('punch2', { venue: { id: 'punch' }, reasons: ['venue', 'region'] }),
  entry('fillmore', {
    venue: { id: 'fillmore' },
    reasons: ['venue', 'artist', 'region'],
    headlinerPerformerId: 'opener',
    supportPerformerIds: ['radiohead'],
  }),
  entry('la', {
    venue: { id: 'forum' },
    reasons: ['artist', 'region'],
    headlinerPerformerId: 'radiohead',
    isNew: true,
  }),
  entry('berlin', { reasons: ['artist'], headlinerPerformerId: 'radiohead' }),
];
const IN_REGION = new Map([
  ['punch1', ['sf']],
  ['punch2', ['sf']],
  ['fillmore', ['sf', 'bay']],
  ['la', ['la']],
]);
const pick = (selection: DiscoverSelection, cutoffs = NO_CUTOFFS) =>
  applySelection(ENTRIES, selection, IN_REGION, cutoffs, TODAY).map((e) => e.id);

test('no filters keep every show', () => {
  assert.equal(isEmptySelection(EMPTY_SELECTION), true);
  assert.equal(isEmptySelection(sel({ newOnly: true })), false);
  assert.equal(isEmptySelection(sel({ venues: 'any' })), false);
  assert.equal(pick(EMPTY_SELECTION).length, ENTRIES.length);
});

test('the Filters button counts filters, not picks', () => {
  assert.equal(activeFilterCount(EMPTY_SELECTION), 0);
  assert.equal(activeFilterCount(sel({ venues: ['punch', 'fillmore'], regions: 'any', newOnly: true })), 3);
});

test('picks in one menu add up; menus and New narrow each other', () => {
  assert.deepEqual(pick(sel({ venues: ['punch'] })), ['punch1', 'punch2']);
  assert.deepEqual(pick(sel({ venues: ['punch', 'fillmore'] })), ['punch1', 'punch2', 'fillmore']);
  assert.deepEqual(pick(sel({ venues: ['punch'], newOnly: true })), ['punch1']);
  assert.deepEqual(pick(sel({ artists: ['radiohead'], regions: ['sf'] })), ['fillmore']);
  assert.deepEqual(pick(sel({ venues: ['punch'], regions: ['la'] })), []);
});

test('an artist pick matches support slots as well as headliners', () => {
  assert.deepEqual(pick(sel({ artists: ['radiohead'] })), ['fillmore', 'la', 'berlin']);
});

test('a region pick keeps followed venues and overlapping regions', () => {
  assert.deepEqual(pick(sel({ regions: ['sf'] })), ['punch1', 'punch2', 'fillmore']);
  assert.deepEqual(pick(sel({ regions: ['bay'] })), ['fillmore']);
});

test('"any" follows the reason, not the ids', () => {
  assert.deepEqual(pick(sel({ venues: 'any' })), ['punch1', 'punch2', 'fillmore']);
  assert.deepEqual(pick(sel({ artists: 'any' })), ['fillmore', 'la', 'berlin']);
  assert.deepEqual(pick(sel({ regions: 'any' })), ['punch1', 'punch2', 'fillmore', 'la']);
  assert.equal(matchesSelection(ENTRIES[4]!, sel({ regions: 'any' }), IN_REGION), false);
});

test('each menu row counts what picking it would show', () => {
  const selection = sel({ regions: ['sf'], venues: ['fillmore'] });
  // Venue rows ignore the venue pick itself but respect the region.
  const venues = facetCounts(ENTRIES, selection, 'venues', IN_REGION, NO_CUTOFFS, TODAY);
  assert.equal(venues.any, 3);
  assert.equal(venues.byId.get('punch'), 2);
  assert.equal(venues.byId.get('fillmore'), 1);
  assert.equal(venues.byId.get('forum'), undefined);
  for (const [id, count] of venues.byId) {
    assert.equal(pick({ ...selection, venues: [id] }).length, count);
  }
  const artists = facetCounts(
    ENTRIES,
    sel({ newOnly: true }),
    'artists',
    IN_REGION,
    NO_CUTOFFS,
    TODAY,
  );
  assert.equal(artists.any, 1);
  assert.equal(artists.byId.get('radiohead'), 1);
});

test('one show billed twice for an artist counts once', () => {
  const twice = entry('x', { headlinerPerformerId: 'a', supportPerformerIds: ['a'] });
  const counts = facetCounts([twice], EMPTY_SELECTION, 'artists', new Map(), NO_CUTOFFS, TODAY);
  assert.equal(counts.byId.get('a'), 1);
});

test('the cutoff trims the union and regions, and only annotates venue and artist picks', () => {
  const cutoffs: FeedCutoffs = {
    venues: '2027-01-10',
    artists: '2027-02-10',
    regions: new Map([['sf', '2027-03-10']]),
  };
  const cut = (selection: DiscoverSelection) => selectionCutoff(selection, cutoffs);
  assert.deepEqual(cut(EMPTY_SELECTION), { date: '2027-01-10', trim: true });
  assert.deepEqual(cut(sel({ regions: ['sf'] })), { date: '2027-03-10', trim: true });
  assert.deepEqual(cut(sel({ regions: 'any' })), { date: '2027-03-10', trim: true });
  assert.deepEqual(cut(sel({ regions: ['portland', 'sf'] })), { date: '2027-03-10', trim: true });
  assert.deepEqual(cut(sel({ regions: ['portland'] })), { date: null, trim: true });
  assert.deepEqual(cut(sel({ venues: ['v'] })), { date: '2027-01-10', trim: false });
  // Such a show is in both feeds, so the longer one decides.
  assert.deepEqual(cut(sel({ venues: ['v'], artists: ['a'] })), { date: '2027-02-10', trim: false });
  assert.deepEqual(cut(sel({ artists: 'any', regions: 'any' })), { date: '2027-03-10', trim: false });
  assert.deepEqual(cut(sel({ artists: 'any', regions: ['portland'] })), { date: null, trim: false });
  assert.deepEqual(cut(sel({ newOnly: true })), { date: null, trim: false });
  assert.deepEqual(selectionCutoff(EMPTY_SELECTION, NO_CUTOFFS), { date: null, trim: true });

  const late = [
    entry('soon', { venue: { id: 'v' }, reasons: ['venue', 'region'] }),
    entry('feb', { showDate: '2027-02-01', venue: { id: 'v' }, reasons: ['venue', 'region'] }),
    entry('apr', { showDate: '2027-04-01', venue: { id: 'v' }, reasons: ['venue', 'region'] }),
  ];
  const ids = (selection: DiscoverSelection) =>
    applySelection(late, selection, new Map(), cutoffs, TODAY).map((e) => e.id);
  assert.deepEqual(ids(EMPTY_SELECTION), ['soon']);
  assert.deepEqual(ids(sel({ regions: 'any' })), ['soon', 'feb']);
  assert.deepEqual(ids(sel({ venues: ['v'] })), ['soon', 'feb', 'apr']);
  // The rows in each menu agree with what picking them shows.
  assert.equal(
    facetCounts(late, EMPTY_SELECTION, 'venues', new Map(), cutoffs, TODAY).byId.get('v'),
    3,
  );
  assert.equal(
    facetCounts(late, EMPTY_SELECTION, 'regions', new Map(), cutoffs, TODAY).any,
    2,
  );
});

test('New keeps digest shows past every cap, and other filters only narrow it', () => {
  const cutoffs: FeedCutoffs = {
    venues: '2027-01-10',
    artists: '2027-01-10',
    regions: new Map([['sf', '2027-01-10']]),
  };
  const entries = [
    entry('late', { showDate: '2027-06-01', reasons: ['venue'], isNew: true }),
    entry('late2', { showDate: '2027-07-01', reasons: ['artist'], isNew: true }),
  ];
  const ids = (selection: DiscoverSelection) =>
    applySelection(entries, selection, new Map(), cutoffs, TODAY).map((e) => e.id);
  assert.deepEqual(ids(sel({ newOnly: true })), ['late', 'late2']);
  assert.deepEqual(ids(sel({ newOnly: true, venues: 'any' })), ['late']);
});

test('a capped region cuts off itself and larger regions round it, not the rest', () => {
  const regions = [
    { id: 'nyc', latitude: 40.71, longitude: -74.0, radiusMiles: 50 },
    { id: 'brooklyn', latitude: 40.65, longitude: -73.95, radiusMiles: 5 },
    { id: 'portland', latitude: 45.52, longitude: -122.68, radiusMiles: 25 },
  ];
  const items = [
    { showDate: '2027-01-05', regionId: 'brooklyn' },
    { showDate: '2027-02-01', regionId: 'nyc' },
    { showDate: '2027-06-01', regionId: 'portland' },
  ];
  const cut = (ids: string[]) => Object.fromEntries(regionCutoffs(items, ids, regions, TODAY));
  assert.deepEqual(cut(['nyc']), { nyc: '2027-02-01' });
  assert.deepEqual(cut(['brooklyn']), { nyc: '2027-01-05', brooklyn: '2027-01-05' });
  assert.deepEqual(cut([]), {});

  // Each region's count in the menu is what picking it shows.
  const cutoffs: FeedCutoffs = {
    ...NO_CUTOFFS,
    regions: regionCutoffs(items, ['nyc'], regions, TODAY),
  };
  const entries = [
    entry('ny', { showDate: '2027-03-01', reasons: ['region'] }),
    entry('pdx', { showDate: '2027-06-01', reasons: ['region'] }),
  ];
  const where = new Map([['ny', ['nyc']], ['pdx', ['portland']]]);
  const counts = facetCounts(entries, EMPTY_SELECTION, 'regions', where, cutoffs, TODAY);
  assert.deepEqual([...counts.byId], [['portland', 1]]);
  assert.equal(counts.any, 0);
  assert.deepEqual(
    applySelection(entries, sel({ regions: ['portland'] }), where, cutoffs, TODAY).map((e) => e.id),
    ['pdx'],
  );
});

test('a digest row leaves once nothing the user follows holds it', () => {
  const sf = { id: 'sf', latitude: 37.77, longitude: -122.42, radiusMiles: 25 };
  const digest = [
    { ...row('gone', '2027-05-01', { reason: 'venue' }), venue: { id: 'punch' } },
    {
      ...row('nearby', '2027-05-02', { reason: 'venue' }),
      venue: { id: 'punch2', latitude: 37.78, longitude: -122.41 },
    },
    {
      ...row('away', '2027-05-03', { reason: 'region' }),
      venue: { id: 'x', latitude: 10, longitude: 10 },
    },
  ];
  const read = (follows: Parameters<typeof buildDiscoverFeed>[2]) =>
    buildDiscoverFeed({ digest }, TODAY, follows).map((e) => [e.id, ...e.reasons]);
  assert.deepEqual(read({ venueIds: new Set(), regions: [sf] }), [['nearby', 'region']]);
  // Lists still loading: trust the snapshot.
  assert.deepEqual(read({}), [
    ['gone', 'venue'],
    ['nearby', 'venue'],
    ['away', 'region'],
  ]);
});

test('the note under a cut list', () => {
  const format = (date: string) => date;
  assert.equal(cutoffNote({ date: null, trim: true }, format), null);
  assert.match(cutoffNote({ date: '2027-01-10', trim: true }, format)!, /through 2027-01-10/);
  assert.match(cutoffNote({ date: '2027-01-10', trim: false }, format)!, /after 2027-01-10 may be/);
});

test("a followed venue's or artist's show counts as theirs from any source", () => {
  const item = {
    ...row('late', '2027-05-01'),
    venue: { id: 'punch' },
    headlinerPerformerId: null,
    supportPerformerIds: ['radiohead'],
  };
  const follows = { venueIds: new Set(['punch']), performerIds: new Set(['radiohead']) };
  assert.deepEqual(buildDiscoverFeed({ region: [item] }, TODAY, follows)[0]!.reasons, [
    'venue',
    'artist',
    'region',
  ]);
  assert.deepEqual(buildDiscoverFeed({ region: [item] }, TODAY)[0]!.reasons, ['region']);
});

test('ticking and unticking', () => {
  assert.deepEqual(toggleFacetId(null, 'a'), ['a']);
  assert.deepEqual(toggleFacetId('any', 'a'), ['a']);
  assert.deepEqual(toggleFacetId(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleFacetId(['a', 'b'], 'a'), ['b']);
  assert.equal(toggleFacetId(['a'], 'a'), null);
});

test('picks the user no longer follows are dropped once the lists are in', () => {
  const selection = sel({ venues: ['a', 'gone'], regions: ['gone'], artists: 'any' });
  assert.equal(keepFollowed(selection, {}), selection);
  const kept = keepFollowed(selection, {
    venues: new Set(['a']),
    regions: new Set(['b']),
    artists: new Set(),
  });
  assert.deepEqual(kept, sel({ venues: ['a'], artists: 'any' }));
  assert.equal(keepFollowed(kept, { venues: new Set(['a']) }), kept);
});

const fromQuery = (query: string) => {
  const params = new URLSearchParams(query);
  return selectionFromParams((name) => params.get(name));
};

test('old ?tab= links keep working', () => {
  assert.deepEqual(fromQuery(''), EMPTY_SELECTION);
  assert.deepEqual(fromQuery('tab=followed'), EMPTY_SELECTION);
  assert.deepEqual(fromQuery('tab=digest'), sel({ newOnly: true }));
  assert.deepEqual(fromQuery('tab=venues'), sel({ venues: 'any' }));
  assert.deepEqual(fromQuery('tab=artists'), sel({ artists: 'any' }));
  assert.deepEqual(fromQuery('tab=regions'), sel({ regions: 'any' }));
  assert.deepEqual(fromQuery('tab=near-you&region=sf'), sel({ regions: ['sf'] }));
});

test('filters round-trip through the URL and leave other params alone', () => {
  for (const selection of [
    EMPTY_SELECTION,
    sel({ newOnly: true, venues: ['a', 'b'] }),
    sel({ artists: 'any', regions: ['sf'] }),
  ]) {
    const params = new URLSearchParams('tab=venues&venue=old&other=1');
    writeSelectionParams(params, selection);
    assert.equal(params.get('other'), '1');
    assert.deepEqual(
      selectionFromParams((name) => params.get(name)),
      selection,
    );
  }
  assert.deepEqual(fromQuery('venue=,&artist=a,a'), sel({ artists: ['a'] }));
});

test('the reasons the active menus are about lead the row', () => {
  assert.deepEqual(reasonsForSelection(['venue', 'artist'], sel({ artists: 'any' })), [
    'artist',
    'venue',
  ]);
  assert.deepEqual(reasonsForSelection(['venue', 'region'], sel({ regions: ['sf'] })), [
    'region',
    'venue',
  ]);
  assert.deepEqual(reasonsForSelection(['venue', 'artist'], EMPTY_SELECTION), ['venue', 'artist']);
  assert.deepEqual(reasonsForSelection(['venue'], sel({ artists: 'any' })), ['venue']);
  // Already in order: the same array, so memoized rows don't re-render.
  const reasons: FeedReason[] = ['venue', 'region'];
  assert.equal(reasonsForSelection(reasons, sel({ venues: 'any' })), reasons);
});

const NAMES: Record<string, string> = {
  punch: 'Punch Line',
  fillmore: 'The Fillmore',
  radiohead: 'Radiohead',
  sf: 'San Francisco',
};
const nameOf = (_: string, id: string) => NAMES[id];

test('chip labels', () => {
  assert.equal(facetChipLabel('venues', null, nameOf), 'Venue');
  assert.equal(facetChipLabel('artists', 'any', nameOf), 'My artists');
  assert.equal(facetChipLabel('venues', ['punch'], nameOf), 'Punch Line');
  assert.equal(facetChipLabel('venues', ['loading'], nameOf), '1 venue');
  assert.equal(facetChipLabel('regions', ['sf', 'la'], nameOf), '2 regions');
});

test('the summary line says what is being shown', () => {
  assert.equal(
    selectionSummary(7, sel({ venues: ['punch'] }), nameOf),
    '7 shows at Punch Line',
  );
  assert.equal(
    selectionSummary(1, sel({ newOnly: true, regions: 'any' }), nameOf),
    '1 new show near you',
  );
  assert.equal(
    describeSelection(
      sel({ venues: ['punch', 'fillmore'], artists: ['radiohead'], regions: ['sf'] }),
      nameOf,
    ),
    'at Punch Line or The Fillmore with Radiohead near San Francisco',
  );
  assert.equal(
    describeSelection(sel({ venues: ['punch', 'fillmore', 'x'], artists: ['loading'] }), nameOf),
    'at 3 venues with 1 artist',
  );
  assert.equal(describeSelection(EMPTY_SELECTION, nameOf), '');
});

test('menu rows: most shows first, then by name', () => {
  const options = [
    { label: 'B', count: 1 },
    { label: 'C', count: 5 },
    { label: 'A', count: 1 },
  ];
  assert.deepEqual(sortFacetOptions(options).map((o) => o.label), ['C', 'A', 'B']);
});

describe('runDates', () => {
  it('gives a run its first and last night, and nothing for a one-off', () => {
    assert.deepEqual(runDates({ runStartDate: '2026-12-11', runEndDate: '2027-02-06' }), {
      start: '2026-12-11',
      end: '2027-02-06',
    });
    assert.equal(runDates({ runStartDate: '2026-12-11', runEndDate: '2026-12-11' }), null);
    assert.equal(runDates({ runStartDate: '2026-12-11', runEndDate: null }), null);
  });
});

describe('isTicketmasterUrl', () => {
  it('goes by the host', () => {
    assert.equal(isTicketmasterUrl('https://www.ticketmaster.com/rent/event/1'), true);
    assert.equal(isTicketmasterUrl('https://www.ticketmaster.co.uk/event/1'), true);
    assert.equal(isTicketmasterUrl('https://sfplayhouse.org/2026-2027-season/rent/'), false);
    assert.equal(isTicketmasterUrl('https://notticketmaster.com/'), false);
    assert.equal(isTicketmasterUrl('https://x.test/?u=ticketmaster.com'), false);
    assert.equal(isTicketmasterUrl(null), false);
  });
});
