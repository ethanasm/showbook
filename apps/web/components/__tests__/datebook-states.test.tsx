/**
 * Datebook W19-W22 components: the shared menu keyboard helper, the
 * context menu's focus handling, the pager, sort header, editable name,
 * loading skeletons, centred message and the empty/error state.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { ContextMenu } from '../ContextMenu';
import { PaginationFooter } from '../PaginationFooter';
import { SortHeader } from '../SortHeader';
import { EditableName } from '../EditableName';
import { PageSkeleton, type SkeletonVariant } from '../PageSkeleton';
import { CenteredMessage } from '../design-system/CenteredMessage';
import { EmptyState } from '../design-system/EmptyState';
import { menuItems, moveMenuFocus, MENU_ITEM_H_TOUCH, MENU_WIDTH } from '../design-system/menu-keys';

afterEach(() => cleanup());

function menuFixture() {
  return render(
    <div role="menu" data-testid="m">
      <button role="menuitem">One</button>
      <button role="menuitem" disabled>
        Off
      </button>
      <button role="menuitem">Two</button>
      <button role="menuitem">Three</button>
    </div>,
  );
}

describe('menu-keys', () => {
  it('lists enabled menu items only', () => {
    const { getByTestId } = menuFixture();
    assert.deepEqual(
      menuItems(getByTestId('m')).map((el) => el.textContent),
      ['One', 'Two', 'Three'],
    );
    assert.deepEqual(menuItems(null), []);
  });

  it('moves with arrows (wrapping), Home and End, and ignores other keys', () => {
    const { getByTestId, getByText } = menuFixture();
    const root = getByTestId('m');
    const press = (key: string) => {
      let handled = false;
      // Drive the helper directly with a synthetic React-shaped event.
      const e = { key, preventDefault: () => (handled = true) } as never;
      const result = moveMenuFocus(e, root);
      return { handled, result };
    };
    getByText('One').focus();
    press('ArrowDown');
    assert.equal(document.activeElement?.textContent, 'Two', 'skips the disabled item');
    press('End');
    assert.equal(document.activeElement?.textContent, 'Three');
    press('ArrowDown');
    assert.equal(document.activeElement?.textContent, 'One', 'wraps to the start');
    press('ArrowUp');
    assert.equal(document.activeElement?.textContent, 'Three', 'wraps to the end');
    press('Home');
    assert.equal(document.activeElement?.textContent, 'One');
    const other = press('a');
    assert.equal(other.result, false);
    assert.equal(other.handled, false);
  });

  it('ArrowUp with nothing focused lands on the last item', () => {
    const { getByTestId } = menuFixture();
    (document.activeElement as HTMLElement | null)?.blur();
    moveMenuFocus({ key: 'ArrowUp', preventDefault() {} } as never, getByTestId('m'));
    assert.equal(document.activeElement?.textContent, 'Three');
  });

  it('does nothing for an empty menu', () => {
    const { container } = render(<div role="menu" />);
    assert.equal(
      moveMenuFocus({ key: 'ArrowDown', preventDefault() {} } as never, container.firstElementChild as HTMLElement),
      false,
    );
  });
});

describe('ContextMenu (Datebook)', () => {
  const items = [
    { label: 'Edit', onClick: () => {} },
    { label: 'sep', onClick: () => {}, separator: true },
    { label: 'Delete', onClick: () => {}, danger: true, icon: <svg data-testid="icon" /> },
  ];

  it('focuses the first item and moves with the arrow keys', () => {
    const { getByTestId } = render(
      <ContextMenu items={items} position={{ x: 4, y: 4 }} onClose={() => {}} />,
    );
    assert.equal(document.activeElement?.textContent, 'Edit');
    fireEvent.keyDown(getByTestId('context-menu'), { key: 'ArrowDown' });
    assert.equal(document.activeElement?.textContent, 'Delete');
    assert.ok(getByTestId('context-menu').querySelector('[role="separator"]'));
    assert.ok(getByTestId('icon'));
  });

  it('closes when focus moves outside, not on a blur to nothing', () => {
    let closed = 0;
    const { getAllByRole, getByRole } = render(
      <>
        <ContextMenu items={items} position={{ x: 4, y: 4 }} onClose={() => closed++} />
        <button type="button">elsewhere</button>
      </>,
    );
    const first = getAllByRole('menuitem')[0]!;
    fireEvent.blur(first, { relatedTarget: null });
    assert.equal(closed, 0);
    fireEvent.blur(first, { relatedTarget: getAllByRole('menuitem')[1] });
    assert.equal(closed, 0);
    fireEvent.blur(first, { relatedTarget: getByRole('button', { name: 'elsewhere' }) });
    assert.equal(closed, 1);
  });

  it('closes on Tab and on scroll', () => {
    let closed = 0;
    const { getByTestId } = render(
      <ContextMenu items={items} position={{ x: 4, y: 4 }} onClose={() => closed++} />,
    );
    fireEvent.keyDown(getByTestId('context-menu'), { key: 'Tab' });
    fireEvent.scroll(document);
    assert.equal(closed, 2);
  });

  it('returns focus to the element that opened it', () => {
    function Host({ open }: { open: boolean }) {
      return (
        <>
          <button data-testid="opener">row</button>
          {open && <ContextMenu items={items} position={{ x: 4, y: 4 }} onClose={() => {}} />}
        </>
      );
    }
    const { getByTestId, rerender } = render(<Host open={false} />);
    getByTestId('opener').focus();
    rerender(<Host open />);
    assert.equal(document.activeElement?.textContent, 'Edit');
    rerender(<Host open={false} />);
    assert.equal(document.activeElement, getByTestId('opener'));
  });

  it('closes on resize', () => {
    let closed = 0;
    render(<ContextMenu items={items} position={{ x: 4, y: 4 }} onClose={() => closed++} />);
    act(() => {
      window.dispatchEvent(new window.Event('resize'));
    });
    assert.equal(closed, 1);
  });

  it('clamps to the viewport', () => {
    const { getByTestId } = render(
      <ContextMenu items={items} position={{ x: 99_999, y: 99_999 }} onClose={() => {}} />,
    );
    const el = getByTestId('context-menu');
    assert.ok(parseFloat(el.style.left) < window.innerWidth);
    assert.ok(parseFloat(el.style.top) < window.innerHeight);
  });

  it('clamps by the real .dbk-pop width, so the right edge is not clipped', () => {
    const { getByTestId } = render(
      <ContextMenu items={items} position={{ x: 99_999, y: 4 }} onClose={() => {}} />,
    );
    const left = parseFloat(getByTestId('context-menu').style.left);
    assert.equal(left + MENU_WIDTH + 8, window.innerWidth);
    const css = readFileSync(path.resolve(__dirname, '..', 'design-system', 'datebook.css'), 'utf8');
    const pop = /\.dbk-pop\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(pop, new RegExp(`width:\\s*${MENU_WIDTH}px`));
  });

  it('menu items are 44px under 900 wide and on touch (CSS)', () => {
    const css = readFileSync(path.resolve(__dirname, '..', 'design-system', 'datebook.css'), 'utf8');
    const block = /@media \(max-width: 899px\), \(pointer: coarse\)\s*\{\s*\.dbk-pop__item,\s*\.dbk-pop--hover \.dbk-pop__item\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(block, new RegExp(`min-height:\\s*${MENU_ITEM_H_TOUCH}px`));
  });
});

describe('PaginationFooter', () => {
  it('hides when everything fits on one page', () => {
    const { queryByTestId, rerender } = render(
      <PaginationFooter currentPage={0} totalPages={1} pageSize={10} totalItems={5} itemLabel="shows" onPageChange={() => {}} />,
    );
    assert.equal(queryByTestId('pagination-footer'), null);

    rerender(
      <PaginationFooter currentPage={0} totalPages={0} pageSize={10} totalItems={0} itemLabel="venues" onPageChange={() => {}} />,
    );
    assert.equal(queryByTestId('pagination-footer'), null);
  });

  it('reads the range and pages with Previous and Next across multiple pages', () => {
    const pages: number[] = [];
    const { getByTestId } = render(
      <PaginationFooter
        currentPage={1}
        totalPages={3}
        pageSize={10}
        totalItems={25}
        itemLabel="shows"
        onPageChange={(p) => pages.push(p)}
        maxWidth={720}
      />,
    );
    const footer = getByTestId('pagination-footer');
    assert.equal(footer.textContent?.includes('Showing 11 to 20 of 25 shows'), true);
    assert.equal(footer.style.maxWidth, '720px');
    assert.equal(getByTestId('pagination-prev').textContent, 'Previous');
    fireEvent.click(getByTestId('pagination-prev'));
    fireEvent.click(getByTestId('pagination-next'));
    assert.deepEqual(pages, [0, 2]);
  });

  it('disables Previous on the first page and Next on the last', () => {
    const { getByTestId, rerender } = render(
      <PaginationFooter currentPage={0} totalPages={2} pageSize={10} totalItems={12} itemLabel="venues" onPageChange={() => {}} />,
    );
    assert.equal((getByTestId('pagination-prev') as HTMLButtonElement).disabled, true);
    assert.equal((getByTestId('pagination-next') as HTMLButtonElement).disabled, false);
    assert.equal(getByTestId('pagination-footer').style.maxWidth, '');
    rerender(
      <PaginationFooter currentPage={1} totalPages={2} pageSize={10} totalItems={12} itemLabel="venues" onPageChange={() => {}} />,
    );
    assert.equal((getByTestId('pagination-prev') as HTMLButtonElement).disabled, false);
    assert.equal((getByTestId('pagination-next') as HTMLButtonElement).disabled, true);
  });
});

describe('SortHeader', () => {
  it('marks the active column and its direction, and toggles', () => {
    const toggled: string[] = [];
    const { getByTestId, rerender } = render(
      <SortHeader field="name" label="Name" sort={{ field: 'name', dir: 'asc' }} onToggle={(f) => toggled.push(f)} />,
    );
    const btn = getByTestId('sort-header-name');
    assert.equal(btn.getAttribute('data-sort-active'), 'asc');
    assert.match(btn.className, /dbk-sorth--active/);
    assert.match(btn.textContent ?? '', /sorted ascending/);
    fireEvent.click(btn);
    assert.deepEqual(toggled, ['name']);

    rerender(
      <SortHeader field="name" label="Name" sort={{ field: 'name', dir: 'desc' }} onToggle={() => {}} align="right" />,
    );
    assert.match(getByTestId('sort-header-name').textContent ?? '', /sorted descending/);
    assert.match(getByTestId('sort-header-name').className, /dbk-sorth--right/);

    rerender(
      <SortHeader field="name" label="Name" sort={{ field: 'city', dir: 'asc' }} onToggle={() => {}} align="center" />,
    );
    const idle = getByTestId('sort-header-name');
    assert.equal(idle.getAttribute('data-sort-active'), null);
    assert.equal(idle.textContent, 'Name');
    assert.match(idle.className, /dbk-sorth--center/);
  });
});

describe('EditableName', () => {
  it('renames through the Rename button and saves on Enter', () => {
    const saved: string[] = [];
    const { getByRole, getByLabelText } = render(
      <EditableName value="The Fillmore" onSave={(n) => saved.push(n)} maxLength={40} />,
    );
    fireEvent.click(getByRole('button', { name: 'Rename The Fillmore' }));
    const input = getByLabelText('Name') as HTMLInputElement;
    assert.equal(document.activeElement, input);
    assert.equal(input.maxLength, 40);
    fireEvent.change(input, { target: { value: '  Fillmore SF ' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    assert.deepEqual(saved, ['Fillmore SF']);
    // Focus goes back to the Rename button after a keyboard/button edit.
    assert.equal(document.activeElement, getByRole('button', { name: 'Rename The Fillmore' }));
  });

  it('a blur-save leaves focus where the user put it', () => {
    const saved: string[] = [];
    const { getByRole, getByLabelText } = render(
      <>
        <EditableName value="The Fillmore" onSave={(n) => saved.push(n)} />
        <button type="button">elsewhere</button>
      </>,
    );
    fireEvent.click(getByRole('button', { name: 'Rename The Fillmore' }));
    const input = getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Fillmore SF' } });
    const other = getByRole('button', { name: 'elsewhere' });
    act(() => other.focus());
    assert.deepEqual(saved, ['Fillmore SF']);
    assert.equal(document.activeElement, other);
  });

  it('opens on double-click; Escape cancels; an unchanged or blank name does not save', () => {
    const saved: string[] = [];
    const { getByText, getByLabelText, queryByLabelText } = render(
      <EditableName value="Radiohead" displayValue={<em>Radiohead</em>} onSave={(n) => saved.push(n)} compact />,
    );
    fireEvent.doubleClick(getByText('Radiohead'));
    let input = getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Other' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    assert.equal(queryByLabelText('Name'), null);

    fireEvent.doubleClick(getByText('Radiohead'));
    input = getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '   ' } });
    act(() => input.blur());
    fireEvent.doubleClick(getByText('Radiohead'));
    input = getByLabelText('Name') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'Enter' });
    assert.deepEqual(saved, []);
  });
});

describe('PageSkeleton', () => {
  const variants: SkeletonVariant[] = [
    'default', 'home', 'discover', 'shows', 'show', 'map', 'list', 'preferences', 'admin', 'table', 'hero',
  ];
  for (const variant of variants) {
    it(`renders a labelled status for ${variant}`, () => {
      const { getByRole } = render(<PageSkeleton variant={variant} />);
      const status = getByRole('status');
      assert.equal(status.getAttribute('aria-label'), 'Loading');
      assert.equal(status.getAttribute('data-variant'), variant);
      assert.ok(status.querySelector('.dbk-skel__b'));
      cleanup();
    });
  }
  it('defaults to the generic variant', () => {
    const { getByRole } = render(<PageSkeleton />);
    assert.equal(getByRole('status').getAttribute('data-variant'), 'default');
  });
});

describe('CenteredMessage', () => {
  it('announces status politely and errors assertively', () => {
    const { getByRole, rerender } = render(<CenteredMessage>Loading show…</CenteredMessage>);
    assert.equal(getByRole('status').textContent, 'Loading show…');
    rerender(<CenteredMessage tone="error">Failed.</CenteredMessage>);
    assert.match(getByRole('alert').className, /dbk-msg--error/);
  });
});

describe('EmptyState (Datebook)', () => {
  it('renders an h1 when asked and the error kind', () => {
    const { getByRole, getByText } = render(
      <EmptyState kind="error" headingLevel={1} title="Something went wrong" body="" />,
    );
    assert.equal(getByRole('heading', { level: 1 }).textContent, 'Something went wrong');
    assert.ok(getByText('Something went wrong', { selector: '.empty-state__eyebrow' }));
  });

  it('keeps the action region hook', () => {
    const { container } = render(
      <EmptyState kind="shows" title="Nothing on the horizon" body="Add one." action={<a href="/add">Add</a>} />,
    );
    assert.ok(container.querySelector('.empty-state__action a'));
    assert.ok(container.querySelector('h2.empty-state__title'));
  });
});
