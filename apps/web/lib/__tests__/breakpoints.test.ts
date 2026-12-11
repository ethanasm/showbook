import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BREAKPOINTS, widthClassFor } from '../breakpoints';

describe('widthClassFor', () => {
  const cases: Array<[number, string]> = [
    [320, 'compact'],
    [599, 'compact'],
    [600, 'medium'],
    [899, 'medium'],
    [900, 'expanded'],
    [1199, 'expanded'],
    [1200, 'wide'],
    [2560, 'wide'],
    [0, 'compact'],
    [-5, 'compact'],
    [Number.NaN, 'compact'],
  ];
  for (const [width, expected] of cases) {
    it(`${width} -> ${expected}`, () => {
      assert.equal(widthClassFor(width), expected);
    });
  }

  it('exposes the class edges', () => {
    assert.deepEqual({ ...BREAKPOINTS }, { medium: 600, expanded: 900, wide: 1200 });
  });
});
