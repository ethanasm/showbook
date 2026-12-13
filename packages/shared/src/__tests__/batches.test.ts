import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EMAIL_IMPORT_BATCH_SIZE, chunk } from '../utils/batches';

describe('chunk', () => {
  it('splits into groups of at most the size, keeping order', () => {
    assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(chunk([1, 2], 2), [[1, 2]]);
    assert.deepEqual(chunk([], 2), []);
  });

  it('never loops on a size below one', () => {
    assert.deepEqual(chunk([1, 2], 0), [[1], [2]]);
    assert.deepEqual(chunk([1, 2, 3], 2.9), [[1, 2], [3]]);
  });

  it('covers a selection larger than one import call', () => {
    const ids = Array.from({ length: EMAIL_IMPORT_BATCH_SIZE * 2 + 3 }, (_, i) => i);
    const batches = chunk(ids, EMAIL_IMPORT_BATCH_SIZE);
    assert.deepEqual(batches.map((b) => b.length), [50, 50, 3]);
    assert.deepEqual(batches.flat(), ids);
  });
});
