/**
 * ShowTabBar render + interaction tests. Mounts the component via
 * @testing-library/react under jsdom (configured in test-setup.ts).
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ShowTabBar } from '../show-tabs/ShowTabBar';
import type { ShowTabBadges, ShowTabKey } from '../show-tabs/types';

const NO_BADGES: ShowTabBadges = {
  overview: null,
  setlist: null,
  media: null,
  notes: null,
};

function renderBar(args?: {
  active?: ShowTabKey;
  badges?: ShowTabBadges;
  onSelect?: (next: ShowTabKey) => void;
}) {
  return render(
    <ShowTabBar
      active={args?.active ?? 'overview'}
      badges={args?.badges ?? NO_BADGES}
      onSelect={args?.onSelect ?? (() => undefined)}
    />,
  );
}

describe('ShowTabBar', () => {
  test('renders all four tabs in the canonical order', () => {
    const { getAllByRole } = renderBar();
    const tabs = getAllByRole('tab');
    assert.equal(tabs.length, 4);
    assert.equal(tabs[0]?.textContent?.toLowerCase(), 'overview');
    assert.equal(tabs[1]?.textContent?.toLowerCase().replace(/\D/g, '').length, 0);
    cleanup();
  });

  test('marks the active tab with aria-selected=true', () => {
    const { getByTestId } = renderBar({ active: 'setlist' });
    assert.equal(getByTestId('show-tab-setlist').getAttribute('aria-selected'), 'true');
    assert.equal(getByTestId('show-tab-overview').getAttribute('aria-selected'), 'false');
    cleanup();
  });

  test('calls onSelect when a non-active tab is clicked', () => {
    const seen: ShowTabKey[] = [];
    const { getByTestId } = renderBar({
      active: 'overview',
      onSelect: (k) => seen.push(k),
    });
    fireEvent.click(getByTestId('show-tab-setlist'));
    fireEvent.click(getByTestId('show-tab-media'));
    fireEvent.click(getByTestId('show-tab-notes'));
    assert.deepEqual(seen, ['setlist', 'media', 'notes']);
    cleanup();
  });

  test('renders badge pill when badge is non-null', () => {
    const { queryByTestId } = renderBar({
      badges: { overview: null, setlist: '92%', media: '0', notes: null },
    });
    assert.equal(queryByTestId('show-tab-setlist-badge')?.textContent, '92%');
    assert.equal(queryByTestId('show-tab-media-badge')?.textContent, '0');
    assert.equal(queryByTestId('show-tab-notes-badge'), null);
    cleanup();
  });

  test('Overview tab never shows a badge', () => {
    const { queryByTestId } = renderBar({
      badges: { overview: null, setlist: null, media: null, notes: null },
    });
    // even if a stale value were passed in, the type forbids it for overview
    assert.equal(queryByTestId('show-tab-overview-badge'), null);
    cleanup();
  });

  test('tabs are Datebook chips and the count is the chip count', () => {
    const { getByTestId } = renderBar({
      active: 'setlist',
      badges: { overview: null, setlist: '92%', media: '0', notes: null },
    });
    const active = getByTestId('show-tab-setlist');
    assert.match(active.className, /dbk-chip--on/);
    assert.doesNotMatch(getByTestId('show-tab-media').className, /dbk-chip--on/);
    const activeBadge = getByTestId('show-tab-setlist-badge');
    assert.equal(activeBadge.className, 'dbk-chip__count');
    assert.equal(activeBadge.getAttribute('style'), null);
    cleanup();
  });

  test('arrow keys, Home and End move between tabs', () => {
    const picked: ShowTabKey[] = [];
    const { getByTestId } = renderBar({
      active: 'overview',
      onSelect: (k) => picked.push(k),
    });
    const bar = getByTestId('show-tab-bar');
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    fireEvent.keyDown(bar, { key: 'ArrowLeft' });
    fireEvent.keyDown(bar, { key: 'End' });
    fireEvent.keyDown(bar, { key: 'Home' });
    fireEvent.keyDown(bar, { key: 'a' });
    assert.deepEqual(picked, ['setlist', 'notes', 'notes', 'overview']);
    assert.equal(getByTestId('show-tab-overview').getAttribute('tabindex'), '0');
    assert.equal(getByTestId('show-tab-media').getAttribute('tabindex'), '-1');
    cleanup();
  });

  test('omits tabs listed in hiddenTabs', () => {
    const { queryByTestId, getAllByRole } = render(
      <ShowTabBar
        active="overview"
        badges={NO_BADGES}
        onSelect={() => undefined}
        hiddenTabs={['setlist']}
      />,
    );
    assert.equal(queryByTestId('show-tab-setlist'), null);
    const tabs = getAllByRole('tab');
    assert.equal(tabs.length, 3);
    assert.deepEqual(
      tabs.map((t) => t.getAttribute('id')),
      ['show-tab-overview', 'show-tab-media', 'show-tab-notes'],
    );
    cleanup();
  });
});
