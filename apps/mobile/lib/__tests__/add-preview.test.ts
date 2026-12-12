import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { addPreview, chatDockWidth, CHAT_DOCK_MEDIUM_MAX_WIDTH } from '../addShow';
import { emptyShowFormValues, type ShowFormValues } from '../showForm';

const NOW = new Date(2026, 11, 9, 22, 30);

const form = (overrides: Partial<ShowFormValues> = {}): ShowFormValues => ({
  ...emptyShowFormValues(),
  ...overrides,
});

describe('addPreview', () => {
  it('shows placeholders for an empty form', () => {
    const p = addPreview(form(), true, NOW);
    assert.equal(p.title, 'New concert');
    assert.equal(p.hasTitle, false);
    assert.equal(p.dateLine, 'Date to come');
    assert.equal(p.venueLine, '');
    assert.equal(p.detailLine, 'Concert');
    assert.equal(p.destination, null);
  });

  it('describes an upcoming ticketed concert', () => {
    const p = addPreview(
      form({
        title: '  Wolf Parade ',
        date: '2027-02-07',
        venueQuery: 'Castro',
        venue: { id: 'v1', name: 'The Castro Theatre', city: 'San Francisco', stateRegion: null, country: null },
        ticketCount: '2',
      }),
      true,
      NOW,
    );
    assert.equal(p.title, 'Wolf Parade');
    assert.equal(p.hasTitle, true);
    assert.equal(p.dateLine, 'Sun, Feb 7, 2027');
    assert.equal(p.venueLine, 'The Castro Theatre, San Francisco');
    assert.equal(p.detailLine, 'Concert, ticketed, 2 tickets');
    assert.equal(p.destination, 'Upcoming');
  });

  it('says watching for an upcoming show without tickets, unless a seat or price implies them', () => {
    const base = form({ date: '2027-02-07' });
    assert.equal(addPreview(base, false, NOW).detailLine, 'Concert, watching');
    assert.equal(addPreview({ ...base, seat: 'GA' }, false, NOW).detailLine, 'Concert, ticketed');
    assert.equal(addPreview({ ...base, pricePaid: '40' }, false, NOW).detailLine, 'Concert, ticketed');
  });

  it('files a past show in the Logbook and leaves out a single ticket', () => {
    const p = addPreview(
      form({ kind: 'theatre', title: 'Hadestown', date: '2024-08-14', venueQuery: 'Walter Kerr', ticketCount: '1' }),
      true,
      NOW,
    );
    assert.equal(p.destination, 'Logbook');
    assert.equal(p.venueLine, 'Walter Kerr');
    assert.equal(p.detailLine, 'Theatre, attended');
  });

  it('shows a festival date range only when the end follows the start', () => {
    const fest = form({ kind: 'festival', date: '2027-08-06', endDate: '2027-08-08' });
    assert.equal(addPreview(fest, true, NOW).dateLine, 'Fri, Aug 6 – Sun, Aug 8, 2027');
    assert.equal(addPreview(fest, true, NOW).title, 'New festival');
    assert.equal(
      addPreview({ ...fest, endDate: '2027-08-01' }, true, NOW).dateLine,
      'Fri, Aug 6, 2027',
    );
    // A concert ignores a stale end date.
    assert.equal(
      addPreview({ ...fest, kind: 'concert' }, true, NOW).dateLine,
      'Fri, Aug 6, 2027',
    );
  });

  it('ignores a zero or unreadable ticket count', () => {
    assert.equal(addPreview(form({ ticketCount: '0' }), true, NOW).detailLine, 'Concert');
    assert.equal(addPreview(form({ ticketCount: 'x' }), true, NOW).detailLine, 'Concert');
  });
});

describe('chatDockWidth', () => {
  it('is full width on phone and absent on tablet', () => {
    assert.equal(chatDockWidth('phone', 390), undefined);
    assert.equal(chatDockWidth('tablet', 1366), undefined);
  });

  it('matches the 640 form column on medium, less a margin on narrow windows', () => {
    assert.equal(chatDockWidth('medium', 820), CHAT_DOCK_MEDIUM_MAX_WIDTH);
    assert.equal(chatDockWidth('medium', 620), 588);
  });

  it('guards against unmeasured widths', () => {
    assert.equal(chatDockWidth('medium', 0), undefined);
    assert.equal(chatDockWidth('medium', Number.NaN), undefined);
  });
});
