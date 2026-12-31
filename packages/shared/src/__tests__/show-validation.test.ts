import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanImportedPrice,
  isRealCalendarDate,
  isShowDateInRange,
  parseValidTicketCount,
  SHOW_DATE_MAX,
  SHOW_DATE_MIN,
  validatePricePaid,
  validateShowDate,
  validateShowEndDate,
  validateTicketCount,
} from '../show-validation';

describe('show-validation', () => {
  it('checks real calendar dates and supported year bounds', () => {
    assert.equal(isRealCalendarDate('2026-06-15'), true);
    assert.equal(isRealCalendarDate('2024-02-29'), true);
    assert.equal(isRealCalendarDate('2025-02-29'), false);
    assert.equal(isRealCalendarDate('2026-13-45'), false);
    assert.equal(isRealCalendarDate('not-a-date'), false);

    assert.equal(isShowDateInRange(SHOW_DATE_MIN), true);
    assert.equal(isShowDateInRange(SHOW_DATE_MAX), true);
    assert.equal(isShowDateInRange('1800-01-01'), false);
    assert.equal(isShowDateInRange('1899-12-31'), false);
    assert.equal(isShowDateInRange('2101-01-01'), false);
    assert.equal(isShowDateInRange('2025-02-29'), false);
  });

  it('validates show dates and festival end dates', () => {
    assert.equal(validateShowDate(''), null);
    assert.equal(validateShowDate('   '), null);
    assert.equal(validateShowDate('2026-08-15'), null);
    assert.match(validateShowDate('1800-01-01') ?? '', /1900.*2100/);
    assert.match(validateShowDate('2200-01-01') ?? '', /1900.*2100/);
    assert.match(validateShowDate('2026-02-30') ?? '', /valid date/i);

    assert.equal(validateShowEndDate('2026-08-15', ''), null);
    assert.equal(validateShowEndDate('2026-08-15', '2026-08-17'), null);
    assert.equal(validateShowEndDate('2026-08-15', '2026-08-15'), null);
    assert.match(validateShowEndDate('2026-08-15', '2026-08-14') ?? '', /on or after/i);
    assert.match(validateShowEndDate('2026-08-15', '1800-01-01') ?? '', /1900.*2100/);
  });

  it('validates and parses ticket counts', () => {
    assert.equal(validateTicketCount(''), null);
    assert.equal(validateTicketCount('1'), null);
    assert.equal(validateTicketCount('4'), null);
    assert.equal(validateTicketCount('999'), null);
    assert.match(validateTicketCount('-3') ?? '', /at least 1/i);
    assert.match(validateTicketCount('0') ?? '', /at least 1/i);
    assert.match(validateTicketCount('1000') ?? '', /999 or fewer/i);
    assert.match(validateTicketCount('1.5') ?? '', /whole number/i);
    assert.match(validateTicketCount('abc') ?? '', /whole number/i);

    assert.equal(parseValidTicketCount(''), 1);
    assert.equal(parseValidTicketCount('3'), 3);
    assert.equal(parseValidTicketCount('-3'), 1);
    assert.equal(parseValidTicketCount('0'), 1);
  });

  it('cleans imported prices', () => {
    assert.equal(cleanImportedPrice('$1,095.00'), '1095.00');
    assert.equal(cleanImportedPrice('1,234,567'), '1234567');
    assert.equal(cleanImportedPrice(' 85 '), '85');
    assert.equal(cleanImportedPrice('85,00'), '');
    assert.equal(cleanImportedPrice('1.095,00'), '');
    assert.equal(cleanImportedPrice('two at $40'), '');
    assert.equal(cleanImportedPrice('-5'), '');
    assert.equal(cleanImportedPrice(null), '');
  });

  it('validates total cost', () => {
    assert.equal(validatePricePaid(''), null);
    assert.equal(validatePricePaid('0'), null);
    assert.equal(validatePricePaid('49.5'), null);
    assert.equal(validatePricePaid('120.00'), null);
    assert.match(validatePricePaid('-50') ?? '', /cannot be negative/i);
    assert.match(validatePricePaid('-0.01') ?? '', /cannot be negative/i);
    assert.match(validatePricePaid('12.345') ?? '', /two decimal places/i);
    assert.match(validatePricePaid('abc') ?? '', /0 or more/i);
  });
});
