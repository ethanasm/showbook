/**
 * Tests for the one-feed Discover model: unioning the venue / artist /
 * region / digest queries, `?tab=` back-compat, and filter counts.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDiscoverFeed,
  countByFilter,
  effectiveShowDate,
  feedCutoff,
  filterFromParam,
  localToday,
  matchesFilter,
  paramForFilter,
  reasonsForFilter,
  regionsByAnnouncement,
  regionsOf,
  countByRegion,
  regionLabels,
  regionFromParam,
  FEED_FILTERS,
} from '@/app/(app)/discover/feed';
import {
  compareAnnouncements,
  DISCOVER_DEFAULT_SORT,
  type Announcement,
} from '@/app/(app)/discover/types';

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

test('?tab= maps old tab names onto the filter chips', () => {
  assert.equal(filterFromParam(null), 'all');
  assert.equal(filterFromParam(''), 'all');
  assert.equal(filterFromParam('followed'), 'all');
  assert.equal(filterFromParam('digest'), 'new');
  assert.equal(filterFromParam('new'), 'new');
  assert.equal(filterFromParam('venues'), 'venues');
  assert.equal(filterFromParam('artists'), 'artists');
  assert.equal(filterFromParam('regions'), 'near-you');
  assert.equal(filterFromParam('near-you'), 'near-you');
});

test('paramForFilter round-trips through filterFromParam', () => {
  for (const { key } of FEED_FILTERS) {
    assert.equal(filterFromParam(paramForFilter(key)), key);
  }
  assert.equal(paramForFilter('all'), null);
});

test('matchesFilter and countByFilter agree', () => {
  const entries = [
    { reasons: ['venue' as const], isNew: true },
    { reasons: ['artist' as const, 'region' as const], isNew: false },
    { reasons: ['region' as const], isNew: true },
  ];
  assert.deepEqual(countByFilter(entries), {
    all: 3,
    new: 2,
    venues: 1,
    artists: 1,
    'near-you': 2,
  });
  assert.equal(matchesFilter(entries[1]!, 'venues'), false);
  assert.equal(matchesFilter(entries[1]!, 'near-you'), true);
});

test('the active filter reason leads the row chip', () => {
  assert.deepEqual(reasonsForFilter(['venue', 'artist'], 'artists'), ['artist', 'venue']);
  assert.deepEqual(reasonsForFilter(['artist', 'region'], 'near-you'), ['region', 'artist']);
  assert.deepEqual(reasonsForFilter(['venue', 'artist'], 'all'), ['venue', 'artist']);
  assert.deepEqual(reasonsForFilter(['venue'], 'artists'), ['venue']);
});

test('localToday formats the local calendar date', () => {
  assert.equal(localToday(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
});

test('column sort on show date uses the clamped date too', () => {
  const base = {
    venueId: 'v',
    kind: 'concert' as const,
    headliner: 'X',
    headlinerPerformerId: null,
    supportPerformerIds: null,
    support: null,
    productionName: null,
    runStartDate: null,
    runEndDate: null,
    performanceDates: null,
    onSaleDate: null,
    onSaleStatus: 'on_sale' as const,
    source: 'ticketmaster',
    ticketUrl: null,
    venue: { id: 'v', name: 'V', city: 'C' },
  };
  const run: Announcement = { ...base, id: 'run', showDate: '2026-12-01' };
  const today: Announcement = { ...base, id: 'today', showDate: TODAY };
  const later: Announcement = { ...base, id: 'later', showDate: '2026-12-20' };
  const sorted = [later, today, run].sort((a, b) =>
    compareAnnouncements(a, b, DISCOVER_DEFAULT_SORT, TODAY),
  );
  assert.deepEqual(sorted.map((a) => a.id), ['run', 'today', 'later']);
  const desc = [run, today, later].sort((a, b) =>
    compareAnnouncements(a, b, { field: 'showDate', dir: 'desc' }, TODAY),
  );
  assert.equal(desc[0]!.id, 'later');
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

test('rows past the cutoff are dropped from every source', () => {
  const venue = [row('v1', '2026-12-12'), row('v2', '2027-01-20')];
  const region = [row('r1', '2026-12-15'), row('r2', '2027-03-01')];
  const digest = [row('d1', '2027-02-01', { reason: 'region' })];
  const cutoff = feedCutoff([venue], TODAY);
  const feed = buildDiscoverFeed({ venue, region, digest }, TODAY, cutoff);
  assert.deepEqual(
    feed.map((e) => e.id),
    ['v1', 'r1', 'v2'],
  );
  // No cutoff keeps everything.
  assert.equal(buildDiscoverFeed({ venue, region, digest }, TODAY).length, 5);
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

test('countByRegion counts only Near you rows, once per region they are in', () => {
  const map = new Map([
    ['a', ['nyc', 'bk']],
    ['b', ['nyc']],
  ]);
  const counts = countByRegion(
    [
      { id: 'a', reasons: ['region'] },
      { id: 'b', reasons: ['artist', 'region'] },
      { id: 'c', reasons: ['region'], regionId: 'bk' },
      { id: 'd', reasons: ['venue'], regionId: 'nyc' },
      { id: 'e', reasons: ['region'] },
    ],
    map,
  );
  assert.deepEqual(Object.fromEntries(counts), { nyc: 2, bk: 2 });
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

test('regionFromParam keeps only a followed region', () => {
  assert.equal(regionFromParam('la', ['la', 'sf']), 'la');
  assert.equal(regionFromParam('gone', ['la', 'sf']), null);
  assert.equal(regionFromParam(null, ['la']), null);
  assert.equal(regionFromParam('', ['la']), null);
});
