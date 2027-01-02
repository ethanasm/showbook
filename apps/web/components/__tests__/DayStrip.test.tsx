import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { DayStrip } from '../../app/(app)/discover/DayStrip';

beforeEach(() => cleanup());

const DAYS = ['2026-12-10', '2026-12-12', '2027-01-04'];

describe('DayStrip', () => {
  it('starts with all dates, then the days with shows, and says which is picked', () => {
    const { getAllByRole } = render(
      <DayStrip today="2026-12-10" days={DAYS} selected="2026-12-12" onPick={() => {}} />,
    );
    const buttons = Array.from(
      getAllByRole('group', { name: 'Filter by date' })[0].querySelectorAll('button.discover-day'),
    );
    assert.deepEqual(buttons.map((b) => b.textContent), ['All dates', 'Today10', 'Sat12', 'Mon4']);
    assert.deepEqual(buttons.map((b) => b.getAttribute('aria-pressed')), ['false', 'false', 'true', 'false']);
    // The name starts with the visible text (WCAG 2.5.3), then says the whole date.
    assert.equal(buttons[3].getAttribute('aria-label'), 'Mon 4, Monday, January 4');
  });

  it('picks a day, and all dates again', () => {
    const picked: (string | null)[] = [];
    const { getByRole } = render(
      <DayStrip today="2026-12-10" days={DAYS} selected={null} onPick={(d) => picked.push(d)} />,
    );
    fireEvent.click(getByRole('button', { name: /^Sat 12/ }));
    fireEvent.click(getByRole('button', { name: 'All dates' }));
    assert.deepEqual(picked, ['2026-12-12', null]);
  });

  it('falls back to a visible date input without showPicker, and takes the same date twice, but no day that has passed', () => {
    const picked: (string | null)[] = [];
    const { getByRole, getByTestId, queryByRole } = render(
      <DayStrip today="2026-12-10" days={DAYS} selected={null} onPick={(d) => picked.push(d)} />,
    );
    const input = getByTestId('discover-day-picker') as HTMLInputElement;
    (input as unknown as { showPicker?: unknown }).showPicker = undefined;
    fireEvent.click(getByRole('button', { name: 'Pick a date' }));

    // The button gives way to the input, focused and in the tab order.
    assert.equal(queryByRole('button', { name: 'Pick a date' }), null);
    assert.equal(document.activeElement, input);
    assert.equal(input.tabIndex, 0);
    assert.equal(input.getAttribute('aria-hidden'), null);

    fireEvent.change(input, { target: { value: '2026-12-09' } });
    assert.deepEqual(picked, []);
    fireEvent.change(input, { target: { value: '2027-01-04' } });
    assert.deepEqual(picked, ['2027-01-04']);
    assert.equal(input.value, '');
    fireEvent.change(input, { target: { value: '2027-01-04' } });
    assert.deepEqual(picked, ['2027-01-04', '2027-01-04']);
  });

  it('uses showPicker when the browser has it', () => {
    let opened = 0;
    const { getByRole, getByTestId } = render(
      <DayStrip today="2026-12-10" days={DAYS} selected={null} onPick={() => {}} />,
    );
    const input = getByTestId('discover-day-picker') as HTMLInputElement;
    (input as unknown as { showPicker: () => void }).showPicker = () => { opened += 1; };
    fireEvent.click(getByRole('button', { name: 'Pick a date' }));
    assert.equal(opened, 1);
    assert.ok(getByRole('button', { name: 'Pick a date' }));
  });

  it('falls back when showPicker throws', () => {
    const { getByRole, getByTestId, queryByRole } = render(
      <DayStrip today="2026-12-10" days={DAYS} selected={null} onPick={() => {}} />,
    );
    const input = getByTestId('discover-day-picker') as HTMLInputElement;
    (input as unknown as { showPicker: () => void }).showPicker = () => {
      throw new Error('NotAllowedError');
    };
    fireEvent.click(getByRole('button', { name: 'Pick a date' }));
    assert.equal(queryByRole('button', { name: 'Pick a date' }), null);
    fireEvent.blur(input);
    assert.ok(getByRole('button', { name: 'Pick a date' }));
  });
});
