import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { stateTransition } from '../show-state';

const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime();

describe('stateTransition', () => {
  it('offers "I have tickets" on a saved show, dated or not', () => {
    const want = { label: 'I have tickets', target: 'ticketed' };
    assert.deepEqual(stateTransition({ state: 'watching', date: '2026-06-11' }, at(1, 9)), want);
    assert.deepEqual(stateTransition({ state: 'watching', date: null }, at(1, 9)), want);
  });

  it('offers "I went" only from the day of the show', () => {
    const show = { state: 'ticketed', date: '2026-06-11' };
    assert.equal(stateTransition(show, at(10, 23)), null);
    assert.deepEqual(stateTransition(show, at(11, 0)), { label: 'I went', target: 'past' });
    assert.deepEqual(stateTransition(show, at(12, 9)), { label: 'I went', target: 'past' });
  });

  it('offers nothing on a past or undated show with tickets', () => {
    assert.equal(stateTransition({ state: 'past', date: '2026-06-11' }, at(12, 9)), null);
    assert.equal(stateTransition({ state: 'ticketed', date: null }, at(12, 9)), null);
  });
});
