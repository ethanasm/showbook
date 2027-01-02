import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildStats, type StatsRow } from '../shows-stats';

const row = (extra: Partial<StatsRow>): StatsRow => ({
  kind: 'concert',
  pricePaid: '20.00',
  venue: { id: 'v1', name: 'Fox Theater', city: 'Oakland' },
  performers: [{ id: 'p1', name: 'Sylvan Esso', role: 'headliner' }, { id: 'p2', name: 'Opener', role: 'support' }],
  ...extra,
});

describe('buildStats', () => {
  it('counts shows, places and headliners, most first', () => {
    const venue = { id: 'v2', name: 'The Castro', city: null };
    const stats = buildStats([row({ kind: 'comedy', venue, performers: [] }), row({}), row({ pricePaid: null })]);
    assert.deepEqual([stats.total, stats.spent, stats.venueCount, stats.artistCount], [3, 40, 2, 1]);
    assert.deepEqual(stats.byKind, [{ kind: 'concert', count: 2 }, { kind: 'comedy', count: 1 }]);
    assert.deepEqual([stats.topVenues[0]?.name, stats.topPerformers[0]?.count], ['Fox Theater', 2]);
  });

  it('leaves out a missed, sold or cancelled show, and keeps what it cost', () => {
    const stats = buildStats([row({}), row({ attendance: 'missed' }), row({ attendance: 'sold' }), row({ ticketStatus: 'cancelled' })]);
    assert.deepEqual([stats.total, stats.spent, stats.topPerformers[0]?.count], [1, 80, 1]);
  });
});
