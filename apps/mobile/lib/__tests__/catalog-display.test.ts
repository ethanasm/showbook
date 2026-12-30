import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  artistRowSubtitle,
  artistSummary,
  catalogListColumns,
  catalogUsesSplit,
  detailColumns,
  detailEyebrow,
  formatShortDate,
  initials,
  pluralShows,
  upcomingSubtitle,
  venueRowSubtitle,
  venueSummary,
  DETAIL_TWO_COLUMN_MIN_WIDTH,
} from '../catalog-display';

describe('formatShortDate', () => {
  it('formats an ISO calendar date', () => {
    assert.equal(formatShortDate('2022-04-02'), 'Apr 2, 2022');
    assert.equal(formatShortDate('2019-12-31'), 'Dec 31, 2019');
  });
  it('returns null for missing or unreadable input', () => {
    assert.equal(formatShortDate(null), null);
    assert.equal(formatShortDate(undefined), null);
    assert.equal(formatShortDate(''), null);
    assert.equal(formatShortDate('April 2'), null);
    assert.equal(formatShortDate('2022-13-02'), null);
  });
});

describe('pluralShows', () => {
  it('pluralises', () => {
    assert.equal(pluralShows(0), '0 shows');
    assert.equal(pluralShows(1), '1 show');
    assert.equal(pluralShows(6), '6 shows');
  });
});

describe('initials', () => {
  it('takes the first and last word', () => {
    assert.equal(initials('Wolf Parade'), 'WP');
    assert.equal(initials('The Extraordinarily Long Named Ensemble'), 'TE');
  });
  it('handles one word, punctuation and empty names', () => {
    assert.equal(initials('Björk'), 'B');
    assert.equal(initials('  !!! '), '?');
    assert.equal(initials(''), '?');
    assert.equal(initials('"Weird Al" Yankovic'), 'WY');
  });
});

describe('venueRowSubtitle', () => {
  it('joins location and show count and flags following', () => {
    assert.deepEqual(
      venueRowSubtitle({ location: 'San Francisco, CA', showCount: 6, isFollowed: true }),
      { text: 'San Francisco, CA, 6 shows', following: true },
    );
  });
  it('drops missing parts', () => {
    assert.deepEqual(venueRowSubtitle({ location: null, showCount: 0, isFollowed: null }), {
      text: '',
      following: false,
    });
    assert.deepEqual(venueRowSubtitle({ location: '', showCount: 1 }), {
      text: '1 show',
      following: false,
    });
  });
});

describe('artistRowSubtitle', () => {
  it('joins show count and last seen', () => {
    assert.deepEqual(
      artistRowSubtitle({ showCount: 3, lastSeen: '2022-04-02', isFollowed: true }),
      { text: '3 shows, last Apr 2, 2022', following: true },
    );
  });
  it('shows a coming show instead of the last one', () => {
    assert.equal(
      artistRowSubtitle({ showCount: 2, lastSeen: '2022-04-02', nextShow: '2099-06-23' }).text,
      '2 shows, next Jun 23, 2099',
    );
  });
  it('omits zero counts and bad dates', () => {
    assert.deepEqual(artistRowSubtitle({ showCount: 0, lastSeen: 'nope' }), {
      text: '',
      following: false,
    });
    assert.deepEqual(artistRowSubtitle({ showCount: null, lastSeen: null, isFollowed: true }), {
      text: '',
      following: true,
    });
  });
});

describe('upcomingSubtitle', () => {
  it('names the first support act and counts the rest', () => {
    assert.equal(upcomingSubtitle({ kind: 'concert', support: ['Cindy'] }), 'Concert, with Cindy');
    assert.equal(
      upcomingSubtitle({ kind: 'festival', support: ['A', 'B', 'C'], onSaleStatus: 'on_sale' }),
      'Festival, with A +2',
    );
  });
  it('gives a run its range', () => {
    assert.equal(
      upcomingSubtitle({ kind: 'theatre', onSaleStatus: 'announced', runStartDate: '2026-12-11', runEndDate: '2027-02-06' }),
      'Theatre, Dec 11 – Feb 6',
    );
    assert.equal(
      upcomingSubtitle({ kind: 'concert', runStartDate: '2026-12-11', runEndDate: '2026-12-11' }),
      'Concert',
    );
  });
  it('falls back to on-sale status, then the kind alone', () => {
    assert.equal(upcomingSubtitle({ kind: 'comedy', support: [], onSaleStatus: 'presale' }), 'Comedy, presale');
    assert.equal(upcomingSubtitle({ kind: 'theatre', support: null, onSaleStatus: 'on_sale' }), 'Theatre, on sale');
    assert.equal(upcomingSubtitle({ kind: 'concert', onSaleStatus: 'announced' }), 'Concert');
    assert.equal(upcomingSubtitle({ kind: 'concert', support: ['  ', null] }), 'Concert');
    assert.equal(upcomingSubtitle({ kind: 'mystery' }), 'Show');
  });
});

describe('layout decisions', () => {
  it('lists two up on medium only', () => {
    assert.equal(catalogListColumns('phone'), 1);
    assert.equal(catalogListColumns('medium'), 2);
    assert.equal(catalogListColumns('tablet'), 1);
  });
  it('splits list and detail on tablet only', () => {
    assert.equal(catalogUsesSplit('phone'), false);
    assert.equal(catalogUsesSplit('medium'), false);
    assert.equal(catalogUsesSplit('tablet'), true);
  });
  it('goes two columns from 840pt of content width', () => {
    assert.equal(detailColumns(390), 1);
    assert.equal(detailColumns(DETAIL_TWO_COLUMN_MIN_WIDTH - 1), 1);
    assert.equal(detailColumns(DETAIL_TWO_COLUMN_MIN_WIDTH), 2);
    assert.equal(detailColumns(986), 2);
    assert.equal(detailColumns(Number.NaN), 1);
  });
});

describe('hero copy', () => {
  it('builds the eyebrow', () => {
    assert.equal(detailEyebrow('venue', true), 'Following, venue');
    assert.equal(detailEyebrow('venue', false), 'Venue');
    assert.equal(detailEyebrow('artist', true), 'Following, artist');
    assert.equal(detailEyebrow('artist', false), 'Artist');
  });
  it('summarises an artist', () => {
    assert.equal(
      artistSummary({ showCount: 3, firstSeen: '2012-05-01', lastSeen: '2022-04-02' }),
      '3 shows, 2012 to 2022',
    );
    assert.equal(artistSummary({ showCount: 1, firstSeen: '2019-01-01', lastSeen: '2019-03-01' }), '1 show, 2019');
    assert.equal(artistSummary({ showCount: 0, firstSeen: null, lastSeen: '2020-01-01' }), '2020');
    assert.equal(artistSummary({ showCount: 2, firstSeen: '2018-01-01' }), '2 shows, 2018');
    assert.equal(artistSummary({ showCount: 0 }), '');
    assert.equal(
      artistSummary({ showCount: 1, nextShow: '2099-06-23' }),
      '1 show, next Jun 23, 2099',
    );
  });
  it('summarises a venue', () => {
    assert.equal(venueSummary({ userShowCount: 2, upcomingCount: 6 }), '2 shows, 6 upcoming');
    assert.equal(venueSummary({ userShowCount: 1, upcomingCount: 0 }), '1 show');
    assert.equal(venueSummary({ userShowCount: 0, upcomingCount: 0 }), '');
  });
});
