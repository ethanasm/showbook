import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { DayStrip, addDays } from '../../app/(app)/discover/DayStrip';

beforeEach(() => cleanup());

describe('addDays', () => {
  it('adds calendar days across month and year ends', () => {
    assert.equal(addDays('2026-12-10', 0), '2026-12-10');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  });
});

describe('DayStrip', () => {
  it('names each day starting with its visible text', () => {
    const { getAllByRole } = render(
      <DayStrip today="2026-12-10" selected="2026-12-11" onJump={() => {}} />,
    );
    const group = getAllByRole('group', { name: 'Jump to a day' })[0];
    const days = Array.from(group.querySelectorAll('button.discover-day'));
    assert.equal(days.length, 7);
    assert.match(days[0].textContent ?? '', /^Today 10, Thursday, December 10$/);
    assert.match(days[1].textContent ?? '', /^Fri 11 December$/);
    assert.equal(days[1].getAttribute('aria-pressed'), 'true');
    assert.equal(days[0].getAttribute('aria-label'), null);
  });

  it('jumps on a day button', () => {
    const jumps: string[] = [];
    const { getByRole } = render(
      <DayStrip today="2026-12-10" selected={null} onJump={(d) => jumps.push(d)} />,
    );
    fireEvent.click(getByRole('button', { name: /^Sat 12/ }));
    assert.deepEqual(jumps, ['2026-12-12']);
  });

  it('falls back to a visible date input without showPicker, and jumps on the same date twice', () => {
    const jumps: string[] = [];
    const { getByRole, getByTestId, queryByRole } = render(
      <DayStrip today="2026-12-10" selected={null} onJump={(d) => jumps.push(d)} />,
    );
    const input = getByTestId('discover-day-picker') as HTMLInputElement;
    (input as unknown as { showPicker?: unknown }).showPicker = undefined;
    fireEvent.click(getByRole('button', { name: 'Pick a date' }));

    // The button gives way to the input, focused and in the tab order.
    assert.equal(queryByRole('button', { name: 'Pick a date' }), null);
    assert.equal(document.activeElement, input);
    assert.equal(input.tabIndex, 0);
    assert.equal(input.getAttribute('aria-hidden'), null);

    fireEvent.change(input, { target: { value: '2027-01-04' } });
    assert.deepEqual(jumps, ['2027-01-04']);
    assert.equal(input.value, '');
    fireEvent.change(input, { target: { value: '2027-01-04' } });
    assert.deepEqual(jumps, ['2027-01-04', '2027-01-04']);
  });

  it('uses showPicker when the browser has it', () => {
    let opened = 0;
    const { getByRole, getByTestId } = render(
      <DayStrip today="2026-12-10" selected={null} onJump={() => {}} />,
    );
    const input = getByTestId('discover-day-picker') as HTMLInputElement;
    (input as unknown as { showPicker: () => void }).showPicker = () => { opened += 1; };
    fireEvent.click(getByRole('button', { name: 'Pick a date' }));
    assert.equal(opened, 1);
    assert.ok(getByRole('button', { name: 'Pick a date' }));
  });

  it('falls back when showPicker throws', () => {
    const { getByRole, getByTestId, queryByRole } = render(
      <DayStrip today="2026-12-10" selected={null} onJump={() => {}} />,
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
