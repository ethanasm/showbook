import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  dateFieldText,
  datePickerBounds,
  initialPickerCursor,
  stepPickerMonth,
  stepPickerYear,
} from '../date-picker';

const TODAY = '2026-12-29';

describe('date picker', () => {
  it('opens on the month of the date in the field, typed or picked', () => {
    assert.deepEqual(initialPickerCursor('2018-08-05', TODAY), { year: 2018, month: 7 });
    assert.deepEqual(initialPickerCursor('Aug 5, 2018', TODAY), { year: 2018, month: 7 });
  });

  it('opens on this month for an empty or unreadable field', () => {
    assert.deepEqual(initialPickerCursor('', TODAY), { year: 2026, month: 11 });
    assert.deepEqual(initialPickerCursor('sometime', TODAY), { year: 2026, month: 11 });
  });

  it('pulls a date outside the range back inside it', () => {
    assert.deepEqual(initialPickerCursor('1920-05-01', TODAY), datePickerBounds(TODAY).min);
  });

  it('steps by month across a year boundary', () => {
    assert.deepEqual(stepPickerMonth({ year: 2026, month: 11 }, 1, TODAY), { year: 2027, month: 0 });
    assert.deepEqual(stepPickerMonth({ year: 2026, month: 0 }, -1, TODAY), { year: 2025, month: 11 });
  });

  it('steps by year and stops at the ends', () => {
    assert.deepEqual(stepPickerYear({ year: 2026, month: 3 }, -1, TODAY), { year: 2025, month: 3 });
    assert.deepEqual(stepPickerYear({ year: 1950, month: 3 }, -1, TODAY), { year: 1950, month: 0 });
    assert.deepEqual(stepPickerYear({ year: 2031, month: 3 }, 1, TODAY), { year: 2031, month: 11 });
  });

  it('shows a stored date the way people write it, and leaves typing alone', () => {
    assert.equal(dateFieldText('2018-08-05'), 'Aug 5, 2018');
    assert.equal(dateFieldText('2018-'), '2018-');
    assert.equal(dateFieldText('2018-02-31'), '2018-02-31');
    assert.equal(dateFieldText('Aug 5'), 'Aug 5');
    assert.equal(dateFieldText(''), '');
  });
});
