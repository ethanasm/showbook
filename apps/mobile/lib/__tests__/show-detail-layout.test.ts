import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  headerIsExpanded,
  initialsFor,
  mediaGridColumns,
  mediaTileSize,
  overviewCellColumns,
  paidCell,
  showDetailLayout,
  stateLabel,
  ticketCountLabel,
  ticketDateLine,
  ticketStub,
  withAlpha,
} from '../show-detail-layout';

const NOW = new Date(2026, 11, 11, 15, 30); // Fri Dec 11 2026, mid-afternoon

describe('showDetailLayout', () => {
  it('stacks below 600, centres a column to 899, splits from 900', () => {
    assert.equal(showDetailLayout(320), 'stacked');
    assert.equal(showDetailLayout(599), 'stacked');
    assert.equal(showDetailLayout(600), 'column');
    assert.equal(showDetailLayout(850), 'column');
    assert.equal(showDetailLayout(899), 'column');
    assert.equal(showDetailLayout(900), 'split');
    assert.equal(showDetailLayout(1366), 'split');
  });
  it('treats an unmeasured width as stacked', () => {
    assert.equal(showDetailLayout(Number.NaN), 'stacked');
    assert.equal(showDetailLayout(0), 'stacked');
  });
});

describe('overviewCellColumns', () => {
  it('is four up only in the centred column', () => {
    assert.equal(overviewCellColumns('stacked'), 2);
    assert.equal(overviewCellColumns('column'), 4);
    assert.equal(overviewCellColumns('split'), 2);
  });
});

describe('headerIsExpanded', () => {
  it('collapses on non-Overview tabs unless the ticket has its own column', () => {
    assert.equal(headerIsExpanded('stacked', 'overview'), true);
    assert.equal(headerIsExpanded('stacked', 'setlist'), false);
    assert.equal(headerIsExpanded('column', 'notes'), false);
    assert.equal(headerIsExpanded('split', 'media'), true);
  });
});

describe('ticketStub', () => {
  it('counts down to an upcoming show', () => {
    assert.deepEqual(ticketStub('2027-02-05', null, false, NOW), { value: '56', label: 'days to go' });
    assert.deepEqual(ticketStub('2026-12-12', null, false, NOW), { value: null, label: 'Tomorrow' });
    assert.deepEqual(ticketStub('2026-12-11', null, false, NOW), { value: null, label: 'Today' });
    assert.deepEqual(ticketStub('2026-12-11', null, false, new Date(2026, 11, 11, 20)), { value: null, label: 'Tonight' });
    assert.deepEqual(ticketStub('2026-12-11', null, false, new Date(2026, 11, 12, 2)), { value: null, label: 'Tonight' });
  });
  it('says On now during a run', () => {
    assert.deepEqual(ticketStub('2026-12-10', '2026-12-13', false, NOW), { value: null, label: 'On now' });
  });
  it('counts back from the last night of a past show', () => {
    assert.deepEqual(ticketStub('2026-08-16', null, true, NOW), { value: '117', label: 'days ago' });
    assert.deepEqual(ticketStub('2026-12-01', '2026-12-10', true, NOW), { value: null, label: 'Went yesterday' });
    assert.deepEqual(ticketStub('2026-12-11', null, true, NOW), { value: null, label: 'Went today' });
  });
  it('handles a missing or unreadable date', () => {
    assert.deepEqual(ticketStub(null, null, false, NOW), { value: null, label: 'Date to be announced' });
    assert.deepEqual(ticketStub('tbd', null, true, NOW), { value: null, label: 'Went' });
    assert.deepEqual(ticketStub('tbd', null, false, NOW), { value: null, label: 'Upcoming' });
  });
});

describe('ticketDateLine', () => {
  it('prints one date in full', () => {
    assert.equal(ticketDateLine('2027-02-07', null), 'Sun, Feb 7, 2027');
    assert.equal(ticketDateLine('2027-02-07', '2027-02-07'), 'Sun, Feb 7, 2027');
  });
  it('adds the time once a performance was chosen, but not to a range', () => {
    assert.equal(ticketDateLine('2027-02-20', null, '19:00'), 'Sat, Feb 20, 2027 · 7 PM');
    assert.equal(ticketDateLine('2027-02-20', null, null), 'Sat, Feb 20, 2027');
    assert.equal(ticketDateLine('2024-08-09', '2024-08-11', '19:00'), 'Fri, Aug 9 – Sun, Aug 11, 2024');
  });
  it('prints a run as a range', () => {
    assert.equal(ticketDateLine('2024-08-09', '2024-08-11'), 'Fri, Aug 9 – Sun, Aug 11, 2024');
  });
  it('falls back when there is no usable date', () => {
    assert.equal(ticketDateLine(null, null), 'Date to be announced');
    assert.equal(ticketDateLine('tbd', null), 'Date to be announced');
    assert.equal(ticketDateLine('2027-02-07', '2027-02-01'), 'Sun, Feb 7, 2027');
  });
});

describe('cell labels', () => {
  it('names the state', () => {
    assert.equal(stateLabel(true, 'ticketed'), 'Went');
    assert.equal(stateLabel(false, 'ticketed'), 'Have tickets');
    assert.equal(stateLabel(false, 'watching'), 'Watching');
  });
  it('prints the price with a per-ticket line', () => {
    assert.deepEqual(paidCell('142', 2), { value: '$142.00', sub: '$71.00 each' });
    assert.deepEqual(paidCell('55.5', 1), { value: '$55.50' });
    assert.deepEqual(paidCell(null, 1), { value: '—' });
    assert.deepEqual(paidCell('free', 1), { value: '—' });
  });
  it('counts tickets', () => {
    assert.equal(ticketCountLabel(1), '1 ticket');
    assert.equal(ticketCountLabel(3), '3 tickets');
    assert.equal(ticketCountLabel(-1), '0 tickets');
  });
});

describe('withAlpha', () => {
  it('converts hex tokens to rgba', () => {
    assert.equal(withAlpha('#1A1408', 0.12), 'rgba(26,20,8,0.12)');
    assert.equal(withAlpha('#fff', 2), 'rgba(255,255,255,1)');
    assert.equal(withAlpha('#000000', -1), 'rgba(0,0,0,0)');
  });
  it('leaves other strings alone', () => {
    assert.equal(withAlpha('rgba(1,2,3,0.5)', 0.2), 'rgba(1,2,3,0.5)');
  });
});

describe('initialsFor', () => {
  it('takes two letters', () => {
    assert.equal(initialsFor('Wolf Parade'), 'WP');
    assert.equal(initialsFor('Lorde'), 'LO');
    assert.equal(initialsFor('  The  Beaches '), 'TB');
    assert.equal(initialsFor(''), '?');
  });
});

describe('media grid sizing', () => {
  it('fits three tiles on a phone and four on iPad', () => {
    assert.equal(mediaGridColumns(288), 3);
    assert.equal(mediaGridColumns(358), 3);
    assert.equal(mediaGridColumns(688), 4);
    assert.equal(mediaGridColumns(0), 3);
    assert.equal(mediaGridColumns(Number.NaN), 3);
  });
  it('divides the width less the gaps', () => {
    assert.equal(mediaTileSize(358, 3), 115);
    assert.equal(mediaTileSize(688, 4), 167);
    assert.equal(mediaTileSize(0, 3), 0);
    assert.equal(mediaTileSize(300, 0), 0);
  });
});
