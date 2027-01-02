/** Discover's one Filters button, and the lists behind it. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EMPTY_SELECTION, type DiscoverSelection, type FacetKey } from '@showbook/shared';
import { Filters, type FilterOption } from '../../app/(app)/discover/Filters';

afterEach(cleanup);

const VENUES: FilterOption[] = [
  { id: 'v1', label: 'Punch Line', detail: 'San Francisco', count: 4 },
  { id: 'v2', label: 'The Echo', detail: 'Los Angeles', count: 1, pending: true },
];

function Harness({
  options = VENUES,
  sheet = false,
  showCounts = true,
  onFollow = () => {},
  onSort = () => {},
}: {
  options?: FilterOption[];
  sheet?: boolean;
  showCounts?: boolean;
  onFollow?: (facet: FacetKey) => void;
  onSort?: (value: string) => void;
}) {
  const [selection, setSelection] = useState<DiscoverSelection>(EMPTY_SELECTION);
  return (
    <Filters
      selection={selection}
      menus={{ venues: { any: 5, options }, artists: { any: 0, options: [] }, regions: { any: 0, options: [] } }}
      newCount={3}
      showCounts={showCounts}
      sheet={sheet}
      resultCount={1}
      sorts={[{ value: 'a', label: 'Soonest first' }, { value: 'b', label: 'Latest first' }]}
      sort="a"
      onSort={onSort}
      onChange={setSelection}
      onFollow={onFollow}
    />
  );
}

const button = () => screen.getByTestId('discover-filters');
const venues = () => screen.getByTestId('discover-filter-venues');
const tick = (id: string) =>
  within(screen.getByTestId(id)).getByRole('checkbox') as HTMLInputElement;
const openVenues = () => {
  fireEvent.click(button());
  fireEvent.click(venues());
};

describe('Filters', () => {
  it('has the order of the list in its last line', () => {
    const picked: string[] = [];
    render(<Harness onSort={(value) => picked.push(value)} />);
    fireEvent.click(button());
    const sort = screen.getByTestId('discover-sort') as HTMLSelectElement;
    assert.equal(sort.selectedOptions[0].textContent, 'Soonest first');
    fireEvent.change(sort, { target: { value: 'b' } });
    assert.deepEqual(picked, ['b']);
  });

  it('keeps the keyboard in the panel when Clear all goes away', () => {
    render(<Harness />);
    openVenues();
    fireEvent.click(tick('discover-option-v1'));
    fireEvent.click(screen.getByTestId('discover-filter-all'));
    assert.equal(screen.queryByTestId('discover-filter-all'), null);
    assert.equal(document.activeElement, screen.getByTestId('discover-filters-done'));
  });

  it('counts the filters in use on the button, and names the picks inside', () => {
    render(<Harness />);
    assert.equal(button().textContent, 'Filters');
    openVenues();
    assert.equal(venues().textContent, 'Venue All');

    fireEvent.click(tick('discover-option-v1'));
    assert.equal(venues().textContent, 'Venue Punch Line');
    fireEvent.click(tick('discover-option-v2'));
    assert.equal(venues().textContent, 'Venue 2 venues');
    assert.equal(button().getAttribute('aria-label'), 'Filters, 1 on');
    fireEvent.click(tick('discover-filter-new'));
    assert.equal(button().textContent, 'Filters2');

    // "Any" replaces the picks, and a second click takes it off.
    fireEvent.click(tick('discover-option-venues-any'));
    assert.equal(tick('discover-option-v1').checked, false);
    fireEvent.click(tick('discover-option-venues-any'));
    assert.equal(venues().textContent, 'Venue All');

    fireEvent.click(tick('discover-option-v2'));
    fireEvent.click(screen.getByLabelText('Clear venue filter'));
    assert.equal(venues().textContent, 'Venue All');
    assert.equal(document.activeElement, venues());

    fireEvent.click(screen.getByTestId('discover-filter-all'));
    assert.equal(button().textContent, 'Filters');
    assert.ok(!screen.queryByTestId('discover-filter-all'));
  });

  it('searches names and cities, and says when nothing matches', () => {
    render(<Harness />);
    openVenues();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'los ang' } });
    assert.ok(screen.queryByTestId('discover-option-v2'));
    assert.ok(!screen.queryByTestId('discover-option-v1'));
    assert.ok(!screen.queryByTestId('discover-option-venues-any'));
    fireEvent.change(search, { target: { value: 'zzz' } });
    assert.ok(screen.getByText('No venue you follow matches “zzz”.'));
  });

  it('moves between rows with the arrow keys and closes on Escape or a click outside', () => {
    render(<Harness />);
    openVenues();
    screen.getByRole('searchbox').focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    assert.equal(document.activeElement, tick('discover-option-venues-any'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    assert.equal(document.activeElement, tick('discover-option-v1'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    assert.equal(document.activeElement, tick('discover-option-venues-any'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    assert.ok(!screen.queryByTestId('discover-filters-panel'));
    assert.equal(document.activeElement, button());

    fireEvent.click(button());
    assert.equal(document.activeElement, tick('discover-filter-new'));
    fireEvent.pointerDown(document.body);
    assert.ok(!screen.queryByTestId('discover-filters-panel'));
  });

  it('offers to follow one when nothing is followed', () => {
    const followed: FacetKey[] = [];
    render(<Harness options={[]} onFollow={(facet) => followed.push(facet)} />);
    openVenues();
    assert.ok(screen.getByText("You don't follow any venues yet."));
    assert.ok(!screen.queryByRole('searchbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Follow a venue' }));
    assert.deepEqual(followed, ['venues']);
    assert.ok(!screen.queryByTestId('discover-filters-panel'));
  });

  it('is a sheet with a result button on compact widths', () => {
    render(<Harness sheet />);
    openVenues();
    fireEvent.click(tick('discover-option-v2'));
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 show' }));
    assert.ok(!screen.queryByTestId('discover-filters-panel'));
    assert.equal(button().textContent, 'Filters1');
  });

  it('leaves counts out until they are known', () => {
    render(<Harness sheet showCounts={false} />);
    openVenues();
    assert.equal(screen.getByTestId('discover-option-v1').textContent, 'Punch LineSan Francisco');
    assert.ok(screen.getByRole('button', { name: 'Done' }));
  });
});
