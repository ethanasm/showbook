import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityParts,
  historySubline,
  kindWithSupport,
  linkedSources,
  onSaleLabel,
  onSaleTone,
  paidPerTicket,
  yearOf,
} from '../catalog-format';

describe('linkedSources', () => {
  it('joins the linked labels in order', () => {
    assert.equal(
      linkedSources([
        ['Ticketmaster', true],
        ['Places', true],
      ]),
      'Ticketmaster, Places',
    );
    assert.equal(
      linkedSources([
        ['Ticketmaster', false],
        ['Places', true],
      ]),
      'Places',
    );
  });

  it('says "Not linked" when nothing is linked', () => {
    assert.equal(linkedSources([['Ticketmaster', false]]), 'Not linked');
    assert.equal(linkedSources([]), 'Not linked');
  });
});

describe('activityParts', () => {
  it('lists past then upcoming, skipping zero counts', () => {
    assert.deepEqual(activityParts(3, 1), [
      { text: '3 past', upcoming: false },
      { text: '1 upcoming', upcoming: true },
    ]);
    assert.deepEqual(activityParts(0, 2), [{ text: '2 upcoming', upcoming: true }]);
    assert.deepEqual(activityParts(4, 0), [{ text: '4 past', upcoming: false }]);
    assert.deepEqual(activityParts(0, 0), []);
  });
});

describe('onSaleLabel / onSaleTone', () => {
  it('maps the known statuses to sentence case', () => {
    assert.equal(onSaleLabel('on_sale'), 'On sale');
    assert.equal(onSaleLabel('presale'), 'Presale');
    assert.equal(onSaleLabel('announced'), 'Announced');
    assert.equal(onSaleLabel('sold_out'), 'Sold out');
    assert.equal(onSaleLabel('cancelled'), 'Cancelled');
  });

  it('falls back to the raw status with spaces', () => {
    assert.equal(onSaleLabel('rescheduled_later'), 'rescheduled later');
  });

  it('is positive only when tickets are on sale', () => {
    assert.equal(onSaleTone('on_sale'), 'positive');
    assert.equal(onSaleTone('sold_out'), 'neutral');
  });
});

describe('kindWithSupport', () => {
  it('appends the support acts', () => {
    assert.equal(kindWithSupport('Concert', ['A', 'B']), 'Concert, with A, B');
  });

  it('is just the kind without support', () => {
    assert.equal(kindWithSupport('Comedy', []), 'Comedy');
    assert.equal(kindWithSupport('Comedy', null), 'Comedy');
    assert.equal(kindWithSupport('Comedy', undefined), 'Comedy');
    assert.equal(kindWithSupport('Comedy', ['']), 'Comedy');
  });
});

describe('paidPerTicket', () => {
  it('shows the total for one ticket and per-ticket for several', () => {
    assert.equal(paidPerTicket('35.00', 1), '$35');
    assert.equal(paidPerTicket(36, 2), '$18/ea');
    assert.equal(paidPerTicket('40', 0), '$40');
    assert.equal(paidPerTicket('40', null), '$40');
  });

  it('is null when the price is unknown', () => {
    assert.equal(paidPerTicket(null, 1), null);
    assert.equal(paidPerTicket(undefined, 1), null);
    assert.equal(paidPerTicket('', 1), null);
    assert.equal(paidPerTicket('free', 1), null);
  });
});

describe('yearOf', () => {
  it('reads the year from an ISO date', () => {
    assert.equal(yearOf('2025-06-07'), '2025');
    assert.equal(yearOf(null), '');
    assert.equal(yearOf(undefined), '');
    assert.equal(yearOf('soon'), '');
  });
});

describe('historySubline', () => {
  it('is the kind and year for a single night', () => {
    assert.equal(historySubline('Concert', '2025-03-01', null), 'Concert, 2025');
    assert.equal(historySubline('Concert', '2025-03-01', '2025-03-01'), 'Concert, 2025');
  });

  it('shows the range for a run of nights', () => {
    assert.equal(
      historySubline('Festival', '2024-08-07', '2024-08-09'),
      'Festival, Aug 7 to Aug 9, 2024',
    );
  });

  it('falls back to the kind when the dates are unusable', () => {
    assert.equal(historySubline('Theatre', null, null), 'Theatre');
    assert.equal(historySubline('Theatre', '2024-13-01', '2024-14-02'), 'Theatre, 2024');
  });
});
