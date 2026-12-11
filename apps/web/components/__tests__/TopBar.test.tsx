import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { TopBar } from '../design-system/TopBar';
import { NAV_ITEMS, BOTTOM_NAV_ITEMS } from '../design-system/nav-items';

afterEach(() => cleanup());

describe('nav items', () => {
  it('top bar has six links in order, bottom bar five with Add in the middle', () => {
    assert.deepEqual(
      NAV_ITEMS.map((i) => i.id),
      ['home', 'discover', 'shows', 'map', 'venues', 'artists'],
    );
    assert.deepEqual(
      BOTTOM_NAV_ITEMS.map((i) => i.id),
      ['home', 'shows', 'add', 'map', 'discover'],
    );
    assert.equal(BOTTOM_NAV_ITEMS[2]!.isAddButton, true);
  });
});

describe('TopBar', () => {
  it('renders six real links in the Primary nav', () => {
    const { getByRole } = render(<TopBar />);
    const nav = getByRole('navigation', { name: 'Primary' });
    const links = within(nav).getAllByRole('link');
    assert.equal(links.length, 6);
    assert.deepEqual(
      links.map((l) => l.getAttribute('href')),
      ['/home', '/discover', '/shows', '/map', '/venues', '/artists'],
    );
  });

  it('marks the active link with aria-current', () => {
    const { getByRole } = render(<TopBar active="shows" />);
    const nav = getByRole('navigation', { name: 'Primary' });
    const current = within(nav).getAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page');
    assert.equal(current.length, 1);
    assert.equal(current[0]!.textContent, 'Shows');
  });

  it('renders counts only for items that have one', () => {
    const { getByRole } = render(<TopBar counts={{ shows: 3, venues: 34, artists: 0 }} />);
    const nav = getByRole('navigation', { name: 'Primary' });
    const text = (name: string) =>
      within(nav).getAllByRole('link').find((l) => l.textContent?.startsWith(name))!.textContent;
    assert.equal(text('Shows'), 'Shows3');
    assert.equal(text('Venues'), 'Venues34');
    assert.equal(text('Artists'), 'Artists0');
    assert.equal(text('Home'), 'Home');
  });

  it('search button is named Search and calls onSearchClick', () => {
    let clicks = 0;
    const { getByRole } = render(<TopBar onSearchClick={() => clicks++} />);
    fireEvent.click(getByRole('button', { name: 'Search' }));
    assert.equal(clicks, 1);
  });

  it('has an Add a show link to /add', () => {
    const { getByRole } = render(<TopBar />);
    assert.equal(getByRole('link', { name: 'Add a show' }).getAttribute('href'), '/add');
  });

  it('puts Venues and Artists in the avatar menu below 900 (matchMedia stub reports compact)', () => {
    const { getByRole } = render(<TopBar counts={{ venues: 5, artists: 7 }} />);
    fireEvent.click(getByRole('button', { name: 'Account menu' }));
    const menu = getByRole('menu');
    assert.ok(within(menu).getByRole('menuitem', { name: /^Venues/ }));
    assert.ok(within(menu).getByRole('menuitem', { name: /^Artists/ }));
  });

  it('passes the admin flag through to the menu', () => {
    const { getByRole, queryByRole } = render(<TopBar isAdmin />);
    fireEvent.click(getByRole('button', { name: 'Account menu' }));
    assert.ok(queryByRole('menuitem', { name: 'Admin' }));
  });
});
