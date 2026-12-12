import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { lineupRowActions, lineupRowLabel, moveLineupRow } from '../lineup-actions';
import type { PerformerRow } from '../showForm';

const row = (id: string, name = id): PerformerRow => ({ id, name, tier: 'support' });

describe('lineupRowLabel', () => {
  it('uses the name, or a kind-aware fallback for an empty row', () => {
    assert.equal(lineupRowLabel(row('a', ' Rich Aucoin '), 'concert'), 'Rich Aucoin');
    assert.equal(lineupRowLabel(row('a', ''), 'theatre'), 'this cast member');
    assert.equal(lineupRowLabel(row('a', '  '), 'festival'), 'this artist');
  });
});

describe('lineupRowActions', () => {
  it('offers change, both moves and remove for a named middle row', () => {
    const ids = lineupRowActions(row('b'), 1, 3, 'concert').map((a) => a.id);
    assert.deepEqual(ids, ['change', 'up', 'down', 'remove']);
  });

  it('drops the moves at the ends and change for an empty row', () => {
    assert.deepEqual(
      lineupRowActions(row('a', ''), 0, 1, 'festival').map((a) => a.id),
      ['remove'],
    );
    assert.deepEqual(lineupRowActions(row('a'), 0, 2, 'comedy').map((a) => a.id), [
      'change',
      'down',
      'remove',
    ]);
    assert.deepEqual(lineupRowActions(row('a'), 1, 2, 'comedy').map((a) => a.id), [
      'change',
      'up',
      'remove',
    ]);
  });

  it('words theatre actions for the cast and marks remove destructive', () => {
    const actions = lineupRowActions(row('a'), 0, 1, 'theatre');
    assert.equal(actions[0]!.label, 'Change cast member');
    const remove = actions.find((a) => a.id === 'remove')!;
    assert.equal(remove.label, 'Remove from cast');
    assert.equal(remove.destructive, true);
    assert.equal(
      lineupRowActions(row('a'), 0, 1, 'festival').find((a) => a.id === 'remove')!.label,
      'Remove from lineup',
    );
  });
});

describe('moveLineupRow', () => {
  const rows = [row('a'), row('b'), row('c')];

  it('moves a row up or down', () => {
    assert.deepEqual(moveLineupRow(rows, 'b', -1).map((r) => r.id), ['b', 'a', 'c']);
    assert.deepEqual(moveLineupRow(rows, 'a', 1).map((r) => r.id), ['b', 'a', 'c']);
    assert.deepEqual(moveLineupRow(rows, 'a', 5).map((r) => r.id), ['b', 'c', 'a']);
  });

  it('returns the same array when nothing moves', () => {
    assert.equal(moveLineupRow(rows, 'a', -1), rows);
    assert.equal(moveLineupRow(rows, 'c', 1), rows);
    assert.equal(moveLineupRow(rows, 'zz', 1), rows);
    assert.equal(moveLineupRow(rows, 'b', 0), rows);
    assert.equal(moveLineupRow(rows, 'b', Number.NaN), rows);
  });
});
