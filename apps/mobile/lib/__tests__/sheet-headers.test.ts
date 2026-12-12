import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  announcementSheetHeader,
  rowAccessibilityLabel,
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
  it('reads title, date and place', () => {
    assert.equal(
      rowAccessibilityLabel({
        title: 'The Midnight',
        date: '2026-05-09',
        venueName: 'Fox Theater',
        city: 'Oakland',
      }),
      'The Midnight, May 9, Fox Theater, Oakland',
    );
  });

  it('says a missing date is to be announced and drops a missing place', () => {
    assert.equal(
      rowAccessibilityLabel({ title: 'Hamilton', date: null, venueName: '  ', city: null }),
      'Hamilton, Date to be announced',
    );
    assert.equal(
      rowAccessibilityLabel({ title: 'Hamilton', date: '2026-05-09' }),
      'Hamilton, May 9',
    );
  });
});
