import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  announcementSheetHeader,
  announcementStatusText,
  rowAccessibilityLabel,
  showRowStatusText,
  showSheetHeader,
} from '../sheet-headers';

describe('showSheetHeader', () => {
  it('puts the venue and short date under the title', () => {
    assert.deepEqual(
      showSheetHeader({
        title: 'The Midnight',
        venueName: 'Fox Theater',
        date: '2027-02-07',
        kind: 'concert',
      }),
      {
        title: 'The Midnight',
        subtitle: 'Fox Theater, Sun Feb 7',
        date: '2027-02-07',
        kind: 'concert',
      },
    );
  });

  it('shows the venue alone when the date is to be announced', () => {
    for (const date of [null, undefined]) {
      const header = showSheetHeader({ title: 'Hamilton', venueName: 'Orpheum', date, kind: 'theatre' });
      assert.equal(header.subtitle, 'Orpheum');
      assert.equal(header.date, null);
    }
  });

  it('treats an unreadable date like the tile does, as to be announced', () => {
    for (const date of ['2027-02-30', '2027-13-01', 'soon']) {
      const header = showSheetHeader({ title: 'Hamilton', venueName: 'Orpheum', date, kind: 'theatre' });
      assert.equal(header.subtitle, 'Orpheum');
      assert.equal(header.date, null);
    }
  });
});

describe('announcementSheetHeader', () => {
  const base = {
    title: 'Wet Leg',
    kind: 'concert' as const,
    venueName: 'The Echo',
    city: 'Los Angeles',
    showDate: '2026-12-11',
  };

  it('matches the Discover header: subtitle, then the date and sale line', () => {
    assert.deepEqual(
      announcementSheetHeader({ ...base, onSaleStatus: 'on_sale', onSaleDate: '2026-11-30' }),
      {
        title: 'Wet Leg',
        subtitle: 'Concert at The Echo, Los Angeles',
        detail: 'Fri, Dec 11, on sale since Nov 30',
        kind: 'concert',
        date: '2026-12-11',
      },
    );
  });

  it('gives the date alone when the feed has no on-sale status (the map)', () => {
    const header = announcementSheetHeader({ ...base, onSaleDate: '2026-11-30' });
    assert.equal(header.detail, 'Fri, Dec 11');
    assert.equal(
      announcementSheetHeader({ ...base, onSaleStatus: 'bogus', onSaleDate: '2026-11-30' }).detail,
      'Fri, Dec 11',
    );
  });

  it('describes a run by its range and date count', () => {
    const header = announcementSheetHeader({
      ...base,
      runStartDate: '2026-12-12',
      runEndDate: '2026-12-15',
      performanceDates: ['2026-12-12', '2026-12-13', '2026-12-15'],
    });
    assert.equal(header.detail, 'Dec 12 – Dec 15, 3 dates');
  });

  it('falls back to the kind noun without a venue', () => {
    assert.equal(
      announcementSheetHeader({ ...base, venueName: null, city: null }).subtitle,
      'Concert',
    );
    assert.equal(
      announcementSheetHeader({ ...base, venueName: undefined }).subtitle,
      'Concert at Los Angeles',
    );
  });
});

describe('rowAccessibilityLabel', () => {
  it('reads title, kind, date, place and status, in that order', () => {
    assert.equal(
      rowAccessibilityLabel({
        title: 'The Midnight',
        kind: 'concert',
        date: '2026-05-09',
        venueName: 'Fox Theater',
        city: 'Oakland',
        status: 'Ticketed in 45 days',
      }),
      'The Midnight, Concert, May 9, Fox Theater, Oakland, Ticketed in 45 days',
    );
  });

  it('names an unknown kind "Show"', () => {
    assert.equal(
      rowAccessibilityLabel({ title: 'Mystery', kind: 'unknown', date: '2026-05-09' }),
      'Mystery, Show, May 9',
    );
  });

  it('says a missing date is to be announced and drops missing parts', () => {
    assert.equal(
      rowAccessibilityLabel({
        title: 'Hamilton',
        kind: null,
        date: null,
        venueName: '  ',
        city: null,
        status: ' ',
      }),
      'Hamilton, Date to be announced',
    );
    assert.equal(
      rowAccessibilityLabel({ title: 'Hamilton', date: '2026-05-09' }),
      'Hamilton, May 9',
    );
  });
});

describe('showRowStatusText', () => {
  it('reads the status line when the row has one', () => {
    assert.equal(
      showRowStatusText('ticketed', { label: 'Ticketed', detail: 'in 45 days' }),
      'Ticketed in 45 days',
    );
    assert.equal(showRowStatusText('past', { label: 'Went', detail: '' }), 'Went');
  });

  it('falls back to the state chip word, nothing for a past show', () => {
    assert.equal(showRowStatusText('watching'), 'Watching');
    assert.equal(showRowStatusText('ticketed', null), 'Ticketed');
    assert.equal(showRowStatusText('wishlist'), 'Wishlist');
    assert.equal(showRowStatusText('past'), '');
  });
});

describe('announcementStatusText', () => {
  const base = { kind: 'concert', showDate: '2026-12-11' };

  it('reads Discover\'s status line', () => {
    assert.equal(
      announcementStatusText({ ...base, onSaleStatus: 'on_sale', support: ['Eliana Glass'] }),
      'On sale with Eliana Glass',
    );
    assert.equal(
      announcementStatusText({ ...base, onSaleStatus: 'sold_out' }),
      'Sold out',
    );
  });

  it('adds On sale soon for digest rows', () => {
    assert.equal(
      announcementStatusText({ ...base, onSaleStatus: 'on_sale', onSaleSoon: true }),
      'On sale, On sale soon',
    );
  });

  it('treats a missing or unknown status as announced', () => {
    assert.equal(announcementStatusText({ ...base }), 'Announced');
    assert.equal(announcementStatusText({ ...base, onSaleStatus: 'bogus' }), 'Announced');
  });
});
