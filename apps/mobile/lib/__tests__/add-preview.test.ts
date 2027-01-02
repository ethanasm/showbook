import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { addPreview, chatDockWidth, CHAT_DOCK_MEDIUM_MAX_WIDTH } from '../addShow';
import { emptyShowFormValues, type ShowFormValues } from '../showForm';

const NOW = new Date(2026, 11, 9, 12, 0);

const form = (patch: Partial<ShowFormValues> = {}) => emptyShowFormValues(patch);

describe('addPreview', () => {
  it('says what is missing on an empty form', () => {
    assert.deepEqual(addPreview(form(), false, '', NOW), {
      kind: 'Concert', status: 'watching', statusLabel: 'Watching', title: 'Your show', hasTitle: false,
      venueLine: 'Venue to be decided', seatLine: '', dateLine: 'No date selected', dateHint: '', timeLine: '',
    });
  });

  const base = form({
    title: 'Wolf Parade', date: '2027-02-07', seat: 'GA',
    venue: { name: 'The Castro Theatre', city: 'San Francisco' },
  });

  it('shows the ticket, its seat and its start', () => {
    const p = addPreview({ ...base, ticketCount: '2' }, true, '7:30 pm', NOW);
    assert.equal(p.statusLabel, 'Have 2 tickets');
    assert.equal(p.venueLine, 'The Castro Theatre · San Francisco');
    assert.equal(p.seatLine, 'GA');
    assert.equal(p.dateLine, 'Sun, Feb 7, 2027');
    assert.deepEqual([p.dateHint, p.timeLine], ['Venue time', '7:30 PM']);
    assert.equal(addPreview(base, true, '', NOW).statusLabel, 'Have tickets');
  });

  it('leaves the seat off when there is no ticket, and never makes up a time', () => {
    const p = addPreview(base, false, '7:30', NOW);
    assert.deepEqual([p.status, p.seatLine, p.timeLine, p.dateHint], ['watching', '', 'Time unknown', 'in 60 days']);
  });

  it('a past show says Attended', () => {
    const p = addPreview({ ...base, date: '2023-11-01' }, false, '', NOW);
    assert.deepEqual([p.statusLabel, p.seatLine, p.dateHint], ['Attended', 'GA', '3 years ago']);
  });

  it('a festival shows its days and no start', () => {
    const fest = form({ kind: 'festival', title: 'Outside Lands', date: '2027-08-06', endDate: '2027-08-08' });
    const p = addPreview(fest, true, '19:30', NOW);
    assert.equal(p.dateLine, 'Fri, Aug 6 – Sun, Aug 8, 2027');
    assert.equal(p.timeLine, '');
    // An end before the start, or one left from another kind, isn't shown.
    assert.equal(addPreview({ ...fest, endDate: '2027-08-01' }, true, '', NOW).dateLine, 'Fri, Aug 6, 2027');
    assert.equal(addPreview({ ...fest, kind: 'concert' }, true, '', NOW).dateLine, 'Fri, Aug 6, 2027');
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
