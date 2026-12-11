import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { AvatarMenu } from '../design-system/AvatarMenu';

afterEach(() => cleanup());

function open(ui = <AvatarMenu userName="Ada Lovelace" userInitials="AL" />) {
  const utils = render(ui);
  const trigger = utils.getByRole('button', { name: 'Account menu' });
  fireEvent.click(trigger);
  return { ...utils, trigger };
}

describe('AvatarMenu', () => {
  it('starts closed and exposes menu semantics on the trigger', () => {
    const { getByRole, queryByRole } = render(<AvatarMenu userInitials="AL" />);
    const trigger = getByRole('button', { name: 'Account menu' });
    assert.equal(trigger.getAttribute('aria-haspopup'), 'menu');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(queryByRole('menu'), null);
  });

  it('opens a menu with Preferences and Sign out, and focuses the first item', () => {
    const { getByRole, getAllByRole, trigger } = open();
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    const items = getAllByRole('menuitem').map((i) => i.textContent);
    assert.deepEqual(items, ['Preferences', 'Sign out']);
    assert.equal(getByRole('menu').getAttribute('aria-label'), 'Ada Lovelace');
    assert.equal(document.activeElement, getAllByRole('menuitem')[0]);
  });

  it('shows Admin only for admins', () => {
    const plain = open();
    assert.equal(plain.queryByRole('menuitem', { name: 'Admin' }), null);
    cleanup();
    const admin = open(<AvatarMenu isAdmin />);
    assert.equal(admin.getByRole('menuitem', { name: 'Admin' }).getAttribute('href'), '/admin');
  });

  it('lists Venues and Artists with counts first when includeBrowse is set', () => {
    const { getAllByRole } = open(
      <AvatarMenu includeBrowse counts={{ venues: 34, artists: 111 }} />,
    );
    const items = getAllByRole('menuitem').map((i) => i.textContent);
    assert.deepEqual(items, ['Venues34', 'Artists111', 'Preferences', 'Sign out']);
  });

  it('omits Venues and Artists by default', () => {
    const { queryByRole } = open();
    assert.equal(queryByRole('menuitem', { name: /Venues/ }), null);
  });

  it('Escape closes the menu and returns focus to the trigger', () => {
    const { getByRole, queryByRole, trigger } = open();
    fireEvent.keyDown(getByRole('menu'), { key: 'Escape' });
    assert.equal(queryByRole('menu'), null);
    assert.equal(document.activeElement, trigger);
  });

  it('arrow keys, Home and End move focus, wrapping at the ends', () => {
    const { getByRole, getAllByRole } = open(<AvatarMenu isAdmin />);
    const items = getAllByRole('menuitem');
    const menu = getByRole('menu');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    assert.equal(document.activeElement, items[1]);
    fireEvent.keyDown(menu, { key: 'End' });
    assert.equal(document.activeElement, items[items.length - 1]);
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    assert.equal(document.activeElement, items[0]);
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    assert.equal(document.activeElement, items[items.length - 1]);
    fireEvent.keyDown(menu, { key: 'Home' });
    assert.equal(document.activeElement, items[0]);
  });

  it('ArrowDown on the closed trigger opens the menu', () => {
    const { getByRole } = render(<AvatarMenu />);
    fireEvent.keyDown(getByRole('button', { name: 'Account menu' }), { key: 'ArrowDown' });
    assert.ok(getByRole('menu'));
  });

  it('Tab closes the menu', () => {
    const { getByRole, queryByRole } = open();
    fireEvent.keyDown(getByRole('menu'), { key: 'Tab' });
    assert.equal(queryByRole('menu'), null);
  });

  it('clicking outside closes it; clicking inside does not', () => {
    const { getByRole, queryByRole } = open();
    fireEvent.mouseDown(getByRole('menu'));
    assert.ok(queryByRole('menu'));
    act(() => {
      fireEvent.mouseDown(document.body);
    });
    assert.equal(queryByRole('menu'), null);
  });

  it('clicking the trigger again toggles it closed', () => {
    const { queryByRole, trigger } = open();
    fireEvent.click(trigger);
    assert.equal(queryByRole('menu'), null);
  });

  it('Sign out calls onSignOut and closes the menu', () => {
    let called = 0;
    const { getByRole, queryByRole } = open(<AvatarMenu onSignOut={() => called++} />);
    fireEvent.click(getByRole('menuitem', { name: 'Sign out' }));
    assert.equal(called, 1);
    assert.equal(queryByRole('menu'), null);
  });

  it('choosing a link closes the menu', () => {
    const { getByRole, queryByRole } = open();
    fireEvent.click(getByRole('menuitem', { name: 'Preferences' }));
    assert.equal(queryByRole('menu'), null);
  });
});
