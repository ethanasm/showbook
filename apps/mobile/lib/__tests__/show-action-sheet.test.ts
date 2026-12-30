import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHOW_ACTION_HEADER_HEIGHT,
  SHOW_ACTION_ROW_HEIGHT,
  showActionBodyHeight,
  showActionRowCount,
  showsTicketsAction,
  showsWentAction,
} from '../show-action-sheet';

const URL = 'https://www.ticketmaster.com/event/x';

describe('showsTicketsAction', () => {
  it('needs a ticket URL and a watching or ticketed show', () => {
    assert.equal(showsTicketsAction(URL, 'watching'), true);
    assert.equal(showsTicketsAction(URL, 'ticketed'), true);
    assert.equal(showsTicketsAction(URL, 'past'), false);
    assert.equal(showsTicketsAction(null, 'watching'), false);
    assert.equal(showsTicketsAction(undefined, 'ticketed'), false);
    assert.equal(showsTicketsAction('', 'watching'), false);
  });
});

describe('showsWentAction', () => {
  const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime();
  it('needs tickets, and the day of the show to have come', () => {
    assert.equal(showsWentAction('ticketed', '2026-06-11', at(10, 23)), false);
    assert.equal(showsWentAction('ticketed', '2026-06-11', at(11, 0)), true);
    assert.equal(showsWentAction('ticketed', '2026-06-11', at(20, 9)), true);
    assert.equal(showsWentAction('watching', '2026-06-11', at(11, 9)), false);
    assert.equal(showsWentAction('past', '2026-06-11', at(11, 9)), false);
    assert.equal(showsWentAction('ticketed', null, at(11, 9)), false);
  });
});

describe('showActionRowCount', () => {
  it('past show from a list: Edit show, Edit setlist, Delete', () => {
    assert.equal(showActionRowCount({ state: 'past', hasTicketStatus: false }), 3);
    assert.equal(showActionRowCount({ state: 'past', ticketUrl: URL, hasTicketStatus: false }), 3);
  });

  it('watching / ticketed add their state action, and Get tickets with a URL', () => {
    assert.equal(showActionRowCount({ state: 'watching', hasTicketStatus: false }), 4);
    assert.equal(showActionRowCount({ state: 'watching', ticketUrl: URL, hasTicketStatus: false }), 5);
    // I went, once the day has come; not before.
    assert.equal(showActionRowCount({ state: 'ticketed', date: '2020-01-01', ticketUrl: URL, hasTicketStatus: false }), 5);
    assert.equal(showActionRowCount({ state: 'ticketed', date: '2999-01-01', ticketUrl: URL, hasTicketStatus: false }), 4);
  });

  it('the ticket-status pair adds two rows (show detail)', () => {
    assert.equal(showActionRowCount({ state: 'ticketed', date: '2020-01-01', ticketUrl: URL, hasTicketStatus: true }), 7);
    assert.equal(showActionRowCount({ state: 'past', hasTicketStatus: true }), 5);
  });
});

describe('showActionBodyHeight', () => {
  it('is the top padding plus 48pt per row', () => {
    assert.equal(SHOW_ACTION_ROW_HEIGHT, 48);
    assert.equal(showActionBodyHeight(3), 152);
    assert.equal(showActionBodyHeight(5), 248);
    assert.equal(showActionBodyHeight(-1), 8);
  });

  it('adds the header when the sheet has one', () => {
    assert.equal(SHOW_ACTION_HEADER_HEIGHT, 60);
    assert.equal(showActionBodyHeight(5, { header: true }), 308);
    assert.equal(showActionBodyHeight(5, { header: false }), 248);
  });
});
