import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { RowMenu, type RowMenuItem } from '../design-system/RowMenu';

const originalMatchMedia = window.matchMedia;

function stubInput(hoverCapable: boolean) {
  window.matchMedia = ((query: string) => ({
      matches: query.includes('hover: hover') ? hoverCapable : false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
});

function items(calls: string[]): RowMenuItem[] {
  return [
    { label: 'Edit', hint: 'E', onSelect: () => calls.push('edit') },
    { label: 'Open page', href: '/shows/1' },
    { label: 'Delete', danger: true, onSelect: () => calls.push('delete') },
  ];
}

describe('RowMenu with a mouse (hover: hover, pointer: fine)', () => {
  beforeEach(() => stubInput(true));

  it('shows no menu and no more button until hovered', () => {
    const { queryByRole } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    assert.ok(!queryByRole("menu"));
    assert.equal(queryByRole('button', { name: /More actions/ }), null);
  });

  it('hover opens a menu whose items carry the given labels', () => {
    const calls: string[] = [];
    const { getByText, getByRole, getAllByRole, container } = render(
      <RowMenu label="Phoebe" items={items(calls)}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.mouseEnter(container.firstElementChild!);
    assert.ok(getByRole('menu'));
    const labels = getAllByRole('menuitem').map((i) => i.textContent);
    assert.deepEqual(labels, ['EditE', 'Open page', 'Delete']);
    assert.equal(getAllByRole('menuitem')[1]?.getAttribute('href'), '/shows/1');
    fireEvent.click(getByText('Edit'));
    assert.deepEqual(calls, ['edit']);
  });

  it('mouse leave closes it', () => {
    const { queryByRole, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.mouseEnter(container.firstElementChild!);
    assert.ok(queryByRole('menu'));
    fireEvent.mouseLeave(container.firstElementChild!);
    assert.ok(!queryByRole("menu"));
  });

  it('focus within the row opens it, and Tab-ing out closes it', () => {
    const { queryByRole, getByRole, container } = render(
      <>
        <RowMenu label="Phoebe" items={items([])}>
          <button type="button">row</button>
        </RowMenu>
        <button type="button">elsewhere</button>
      </>,
    );
    const inner = getByRole('button', { name: 'row' });
    act(() => inner.focus());
    assert.ok(queryByRole('menu'));
    const other = getByRole('button', { name: 'elsewhere' });
    fireEvent.blur(inner, { relatedTarget: other });
    assert.ok(!queryByRole("menu"));
    assert.ok(container);
  });

  it('right-click opens the same menu and prevents the browser menu', () => {
    const { getAllByRole, getByTestId, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    const notPrevented = fireEvent.contextMenu(container.firstElementChild!, {
      clientX: 40,
      clientY: 50,
    });
    assert.equal(notPrevented, false);
    assert.equal(getAllByRole('menuitem').length, 3);
    assert.ok(getByTestId('context-menu'));
  });

  // A row at (100, 200), 60 tall: the row fallback opens at (124, 230),
  // well clear of the 8px viewport clamp a (0, 0) point would land on.
  function renderAtRow() {
    // jsdom lays nothing out: give the viewport a size so the clamp is real.
    for (const [k, v] of [['clientWidth', 1024], ['clientHeight', 768]] as const) {
      Object.defineProperty(document.documentElement, k, { configurable: true, get: () => v });
    }
    const r = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    const root = r.container.firstElementChild as HTMLElement;
    root.getBoundingClientRect = () =>
      ({ left: 100, top: 200, width: 300, height: 60, right: 400, bottom: 260, x: 100, y: 200, toJSON() {} }) as DOMRect;
    return { ...r, root };
  }

  it('a contextmenu event without coordinates opens at the row', () => {
    const { getByTestId, root } = renderAtRow();
    act(() => {
      root.dispatchEvent(new window.Event('contextmenu', { bubbles: true, cancelable: true }));
    });
    const menu = getByTestId('context-menu');
    assert.equal(menu.style.left, '124px');
    assert.equal(menu.style.top, '230px');
  });

  it('a keyboard contextmenu at (0, 0) opens at the row, not the corner', () => {
    const { getByTestId, root } = renderAtRow();
    fireEvent.contextMenu(root, { clientX: 0, clientY: 0 });
    const menu = getByTestId('context-menu');
    assert.equal(menu.style.left, '124px');
    assert.equal(menu.style.top, '230px');
  });

  it('a pointer contextmenu opens at the pointer', () => {
    const { getByTestId, root } = renderAtRow();
    fireEvent.contextMenu(root, { clientX: 40, clientY: 50 });
    const menu = getByTestId('context-menu');
    assert.equal(menu.style.left, '40px');
    assert.equal(menu.style.top, '50px');
  });

  it('the keyboard context-menu key opens it', () => {
    const { getAllByRole, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div tabIndex={0}>row</div>
      </RowMenu>,
    );
    fireEvent.keyDown(container.firstElementChild!.firstElementChild!, { key: 'ContextMenu' });
    assert.equal(getAllByRole('menuitem').length, 3);
  });

  it('Escape closes and an outside mousedown closes a right-click menu', () => {
    const { queryByRole, getByRole, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.contextMenu(container.firstElementChild!);
    fireEvent.keyDown(getByRole('menu'), { key: 'Escape' });
    assert.ok(!queryByRole("menu"));
    fireEvent.contextMenu(container.firstElementChild!);
    act(() => {
      fireEvent.mouseDown(document.body);
    });
    assert.ok(!queryByRole("menu"));
  });

  it('arrow keys move between items', () => {
    const { getByRole, getAllByRole, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.contextMenu(container.firstElementChild!);
    const list = getAllByRole('menuitem');
    assert.equal(document.activeElement, list[0]);
    fireEvent.keyDown(getByRole('menu'), { key: 'ArrowDown' });
    assert.equal(document.activeElement, list[1]);
    fireEvent.keyDown(getByRole('menu'), { key: 'End' });
    assert.equal(document.activeElement, list[2]);
    fireEvent.keyDown(getByRole('menu'), { key: 'ArrowDown' });
    assert.equal(document.activeElement, list[0]);
  });

  it('choosing an item closes the menu', () => {
    const { getByText, queryByRole, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.mouseEnter(container.firstElementChild!);
    fireEvent.click(getByText('Delete'));
    assert.ok(!queryByRole("menu"));
  });

  it('clicks inside the menu do not reach the row', () => {
    let rowClicks = 0;
    const { getByText, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div onClick={() => rowClicks++}>row</div>
      </RowMenu>,
    );
    fireEvent.mouseEnter(container.firstElementChild!);
    fireEvent.click(getByText('Edit'));
    assert.equal(rowClicks, 0);
  });
});

describe('RowMenu dismissal and focus (mouse)', () => {
  beforeEach(() => stubInput(true));

  it('Escape on the row hides the hover popover until the pointer re-enters', () => {
    const { queryByRole, getByRole, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <button type="button">row</button>
      </RowMenu>,
    );
    const root = container.firstElementChild!;
    fireEvent.mouseEnter(root);
    assert.ok(queryByRole('menu'));
    fireEvent.keyDown(getByRole('button', { name: 'row' }), { key: 'Escape' });
    assert.ok(!queryByRole('menu'));
    fireEvent.mouseLeave(root);
    fireEvent.mouseEnter(root);
    assert.ok(queryByRole('menu'));
  });

  it('Escape with focus inside the menu returns focus to the row', () => {
    const { getByRole, getAllByRole, queryByRole } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <button type="button">row</button>
      </RowMenu>,
    );
    const row = getByRole('button', { name: 'row' });
    act(() => row.focus());
    act(() => getAllByRole('menuitem')[0]!.focus());
    fireEvent.keyDown(getByRole('menu'), { key: 'Escape' });
    assert.ok(!queryByRole('menu'));
    assert.equal(document.activeElement, row);
  });

  it('selecting an item returns focus to the row', () => {
    const { getByRole, getByText, queryByRole } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <button type="button">row</button>
      </RowMenu>,
    );
    const row = getByRole('button', { name: 'row' });
    act(() => row.focus());
    const edit = getByText('Edit');
    act(() => edit.focus());
    fireEvent.click(edit);
    assert.ok(!queryByRole('menu'));
    assert.equal(document.activeElement, row);
  });

  it('keeps the popover invisible and inert through the intent delay (CSS)', () => {
    const css = readFileSync(path.resolve(__dirname, '..', 'design-system', 'datebook.css'), 'utf8');
    const kf = /@keyframes dbk-pop-in\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    assert.match(kf, /from\s*\{[^}]*visibility:\s*hidden/);
    assert.match(kf, /to\s*\{[^}]*visibility:\s*visible/);
  });

  it('menu items keep a visible focus ring (CSS)', () => {
    const css = readFileSync(path.resolve(__dirname, '..', 'design-system', 'datebook.css'), 'utf8');
    const rule = /\.dbk-pop__item:focus-visible\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(rule, /outline:\s*2px solid var\(--ink\)/);
    assert.doesNotMatch(rule, /outline:\s*none/);
  });
});

describe('RowMenu on touch (no hover)', () => {
  beforeEach(() => stubInput(false));

  it('shows a More actions button instead of a hover menu', () => {
    const { getByRole, queryByRole, container } = render(
      <RowMenu label="Phoebe Bridgers" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.mouseEnter(container.firstElementChild!);
    assert.ok(!queryByRole("menu"));
    const btn = getByRole('button', { name: 'More actions for Phoebe Bridgers' });
    assert.equal(btn.getAttribute('aria-haspopup'), 'dialog');
  });

  it('tapping it opens a sheet with the same items; selecting runs and closes', () => {
    const calls: string[] = [];
    const { getByRole, queryByRole } = render(
      <RowMenu label="Phoebe" items={items(calls)}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.click(getByRole('button', { name: 'More actions for Phoebe' }));
    const dialog = getByRole('dialog', { name: 'Phoebe' });
    const labels = within(dialog)
      .getAllByRole('menuitem')
      .map((i) => i.textContent);
    assert.deepEqual(labels, ['EditE', 'Open page', 'Delete']);
    fireEvent.click(within(dialog).getByText('Delete'));
    assert.deepEqual(calls, ['delete']);
    assert.equal(queryByRole('dialog'), null);
  });

  it('closing the sheet returns focus to the more button', () => {
    const { getByRole, queryByRole } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    const btn = getByRole('button', { name: 'More actions for Phoebe' });
    btn.focus();
    fireEvent.click(btn);
    fireEvent.keyDown(getByRole('dialog'), { key: 'Escape' });
    assert.equal(queryByRole('dialog'), null);
    assert.equal(document.activeElement, btn);
  });

  it('long-press (contextmenu) opens the sheet too', () => {
    const { getByRole, container } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div>row</div>
      </RowMenu>,
    );
    fireEvent.contextMenu(container.firstElementChild!);
    assert.ok(getByRole('dialog'));
  });

  it('the more button click does not reach the row', () => {
    let rowClicks = 0;
    const { getByRole } = render(
      <RowMenu label="Phoebe" items={items([])}>
        <div onClick={() => rowClicks++}>row</div>
      </RowMenu>,
    );
    fireEvent.click(getByRole('button', { name: 'More actions for Phoebe' }));
    assert.equal(rowClicks, 0);
  });
});
