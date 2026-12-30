import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FOLLOWING_COPY, followingRows } from '../following';

describe('followingRows', () => {
  it('waits for the list of the open tab only', () => {
    assert.equal(followingRows('venues', { artists: [] }), undefined);
    assert.deepEqual(followingRows('artists', { artists: [] }), []);
  });

  it('sorts artists by name without touching the cached list', () => {
    const artists = [
      { id: '2', name: 'Phoenix' },
      { id: '1', name: 'Bon Iver' },
    ];
    assert.deepEqual(
      followingRows('artists', { artists })!.map((r) => r.name),
      ['Bon Iver', 'Phoenix'],
    );
    assert.equal(artists[0]!.name, 'Phoenix');
  });

  it('shows a venue city when it is known', () => {
    const rows = followingRows('venues', {
      venues: [
        { id: '1', name: 'A', city: 'Oakland' },
        { id: '2', name: 'B', city: 'Unknown' },
        { id: '3', name: 'C', city: null },
      ],
    })!;
    assert.deepEqual(rows.map((r) => r.detail), ['Oakland', null, null]);
  });

  it('marks paused regions', () => {
    const rows = followingRows('regions', {
      regions: [
        { id: '1', cityName: 'Oakland', radiusMiles: 25, active: true },
        { id: '2', cityName: 'Portland', radiusMiles: 50, active: false },
      ],
    })!;
    assert.deepEqual(rows, [
      { id: '1', name: 'Oakland', detail: 'Within 25 miles', paused: false },
      { id: '2', name: 'Portland', detail: 'Paused · within 50 miles', paused: true },
    ]);
  });

  it('has copy for every tab', () => {
    assert.deepEqual(Object.keys(FOLLOWING_COPY).sort(), ['artists', 'regions', 'venues']);
  });
});
