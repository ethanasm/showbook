import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clampPage } from '../pagination';

describe('clampPage', () => {
  it('goes back to the last page that still has rows', () => {
    // 13 shows, 12 a page: deleting the only row on page 2 leaves one page.
    assert.equal(clampPage(1, 1), 0);
    assert.equal(clampPage(4, 3), 2);
  });

  it('leaves a page that exists alone, and starts an empty list at 0', () => {
    assert.equal(clampPage(1, 2), 1);
    assert.equal(clampPage(0, 0), 0);
  });
});
