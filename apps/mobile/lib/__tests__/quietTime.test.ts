import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isClock, quietTime } from '../quietTime';

describe('quiet hours on the phone', () => {
  it('keep a time that could be read as either half of the day once it is known', () => {
    for (const [typed, saved] of [['10 AM', '10:00'], ['12 PM', '12:00'], ['11:30 am', '11:30'], ['22:00', '22:00']] as const) {
      const value = quietTime(typed, '08:00');
      assert.equal(value, saved);
      // Leaving the field says the same again.
      assert.equal(quietTime(value, value), saved);
      assert.ok(isClock(value));
    }
  });

  it('do not guess, and keep the text', () => {
    for (const typed of ['10:30', '1', '']) {
      const value = quietTime(typed, '08:00');
      assert.equal(value.trim(), typed);
      assert.equal(isClock(value), false);
      assert.equal(quietTime(value, value), value);
    }
  });
});
