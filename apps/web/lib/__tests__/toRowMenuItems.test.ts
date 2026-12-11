import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toRowMenuItems } from '../useShowContextMenu';

describe('toRowMenuItems', () => {
  it('drops separators and keeps label, danger, disabled and the handler', () => {
    const onEdit = () => {};
    const items = toRowMenuItems([
      { label: 'Edit', onClick: onEdit },
      { label: '', onClick: () => {}, separator: true },
      { label: 'Mark attended', onClick: () => {}, disabled: true },
      { label: 'Delete', onClick: () => {}, danger: true },
    ]);
    assert.deepEqual(
      items.map(({ label, danger, disabled }) => ({ label, danger, disabled })),
      [
        { label: 'Edit', danger: undefined, disabled: undefined },
        { label: 'Mark attended', danger: undefined, disabled: true },
        { label: 'Delete', danger: true, disabled: undefined },
      ],
    );
    assert.equal(items[0]?.onSelect, onEdit);
  });
});
