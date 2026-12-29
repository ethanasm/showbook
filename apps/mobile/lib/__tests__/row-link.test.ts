import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { rowLinkHandlers } from '../row-link';

describe('rowLinkHandlers', () => {
  it('gives a link its press and the row long press', () => {
    const open = () => {};
    const sheet = () => {};
    assert.deepEqual(rowLinkHandlers(open, sheet), { onPress: open, onLongPress: sheet });
  });

  it('gives plain text no handlers, so the row keeps the tap', () => {
    assert.deepEqual(rowLinkHandlers(undefined, () => {}), {});
  });
});
