import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ContextMenu } from '../ContextMenu';

afterEach(() => cleanup());

describe('ContextMenu', () => {
  it('exposes a menu of menuitems and keeps the context-menu test id', () => {
    const { getByTestId, getAllByRole } = render(
      <ContextMenu
        position={{ x: 10, y: 10 }}
        onClose={() => {}}
        items={[
          { label: 'Edit', onClick: () => {} },
          { label: 'x', onClick: () => {}, separator: true },
          { label: 'Delete', onClick: () => {}, danger: true },
        ]}
      />,
    );
    assert.equal(getByTestId('context-menu').getAttribute('role'), 'menu');
    assert.deepEqual(
      getAllByRole('menuitem').map((i) => i.textContent),
      ['Edit', 'Delete'],
    );
  });

  it('runs the item then closes; disabled items do nothing', () => {
    const calls: string[] = [];
    const { getByText } = render(
      <ContextMenu
        position={{ x: 0, y: 0 }}
        onClose={() => calls.push('close')}
        items={[
          { label: 'Edit', onClick: () => calls.push('edit') },
          { label: 'Nope', onClick: () => calls.push('nope'), disabled: true },
        ]}
      />,
    );
    fireEvent.click(getByText('Nope'));
    fireEvent.click(getByText('Edit'));
    assert.deepEqual(calls, ['edit', 'close']);
  });

  it('closes on Escape and on an outside mousedown', () => {
    let closed = 0;
    render(
      <ContextMenu position={{ x: 0, y: 0 }} onClose={() => closed++} items={[{ label: 'Edit', onClick: () => {} }]} />,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.mouseDown(document.body);
    assert.equal(closed, 2);
  });
});
