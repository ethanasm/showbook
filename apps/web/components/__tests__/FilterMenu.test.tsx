import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Facet } from '@showbook/shared';
import { FilterMenu, type FilterOption } from '../../app/(app)/discover/FilterMenu';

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
}: {
  options?: FilterOption[];
  sheet?: boolean;
  showCounts?: boolean;
  onFollow?: () => void;
}) {
  const [value, setValue] = useState<Facet>(null);
  return (
    <FilterMenu
      facet="venues"
      value={value}
      options={options}
      anyCount={5}
      showCounts={showCounts}
      sheet={sheet}
      resultCount={1}
      onChange={setValue}
      onFollow={onFollow}
    />
  );
}

const chip = () => screen.getByTestId('discover-filter-venues');
const tick = (id: string) =>
  within(screen.getByTestId(`discover-option-${id}`)).getByRole('checkbox') as HTMLInputElement;

describe('FilterMenu', () => {
  it('names the picks on the chip and clears them', () => {
    render(<Harness />);
    assert.equal(chip().textContent, 'Venue');
    assert.equal(chip().getAttribute('aria-label'), 'Filter by venue');
    fireEvent.click(chip());

    fireEvent.click(tick('v1'));
    assert.equal(tick('v1').checked, true);
    assert.equal(chip().textContent, 'Punch Line');
    assert.equal(chip().getAttribute('aria-label'), 'Venue filter: Punch Line');
    fireEvent.click(tick('v2'));
    assert.equal(chip().textContent, '2 venues');

    // "Any" replaces the picks, and a second click takes it off.
    fireEvent.click(tick('venues-any'));
    assert.equal(tick('v1').checked, false);
    fireEvent.click(tick('venues-any'));
    assert.equal(chip().textContent, 'Venue');

    fireEvent.click(tick('v2'));
    fireEvent.click(screen.getByLabelText('Clear venue filter'));
    assert.equal(chip().textContent, 'Venue');
    assert.ok(!screen.queryByTestId('discover-menu-venues'));
    assert.equal(document.activeElement, chip());
  });

  it('searches names and cities, and says when nothing matches', () => {
    render(<Harness />);
    fireEvent.click(chip());
    const search = screen.getByRole('searchbox');
    assert.equal(document.activeElement, search);
    fireEvent.change(search, { target: { value: 'los ang' } });
    assert.ok(screen.queryByTestId('discover-option-v2'));
    assert.ok(!screen.queryByTestId('discover-option-v1'));
    assert.ok(!screen.queryByTestId('discover-option-venues-any'));
    fireEvent.change(search, { target: { value: 'zzz' } });
    assert.ok(screen.getByText('No venue you follow matches “zzz”.'));
  });

  it('moves between rows with the arrow keys and closes on Escape or a click outside', () => {
    render(<Harness />);
    fireEvent.click(chip());
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    assert.equal(document.activeElement, tick('venues-any'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    assert.equal(document.activeElement, tick('v1'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    assert.equal(document.activeElement, tick('venues-any'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    assert.ok(!screen.queryByTestId('discover-menu-venues'));
    assert.equal(document.activeElement, chip());

    fireEvent.click(chip());
    fireEvent.pointerDown(document.body);
    assert.ok(!screen.queryByTestId('discover-menu-venues'));
  });

  it('offers to follow one when nothing is followed', () => {
    let followed = 0;
    render(<Harness options={[]} onFollow={() => (followed += 1)} />);
    fireEvent.click(chip());
    assert.ok(screen.getByText("You don't follow any venues yet."));
    assert.ok(!screen.queryByRole('searchbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Follow a venue' }));
    assert.equal(followed, 1);
    assert.ok(!screen.queryByTestId('discover-menu-venues'));
  });

  it('is a sheet with a result button on compact widths', () => {
    render(<Harness sheet />);
    fireEvent.click(chip());
    fireEvent.click(tick('v2'));
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 show' }));
    assert.ok(!screen.queryByTestId('discover-menu-venues'));
    assert.equal(chip().textContent, 'The Echo');
  });

  it('leaves counts out until they are known', () => {
    render(<Harness sheet showCounts={false} />);
    fireEvent.click(chip());
    assert.equal(screen.getByTestId('discover-option-v1').textContent, 'Punch LineSan Francisco');
    assert.ok(screen.getByRole('button', { name: 'Done' }));
  });
});
