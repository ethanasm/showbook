import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPriceInput, parsePrice, priceError, PRICE_ERROR } from '../price';

describe('parsePrice', () => {
  const cases: [string, string | null][] = [
    ['45.50', '45.50'],
    ['45,50', '45.50'],
    ['45,5', '45.5'],
    ['$45.50', '45.50'],
    ['45,50 €', '45.50'],
    ['85', '85'],
    ['45,', '45'],
    [',50', '0.50'],
    ['1,234', '1234'],
    ['1,234.50', '1234.50'],
    ['1.234,50', '1234.50'],
    ['1,234,567.89', '1234567.89'],
    ['1.234.567', '1234567'],
    ['1.234', null],
    ['1.2.3', null],
    ['45.505', null],
    ['0,123', null],
    ['12,34,56', null],
    ['1,234,56', null],
    ['1234,567.8', null],
    ['.', null],
    ['', null],
    ['free', null],
    ['123456789', null],
  ];
  for (const [typed, stored] of cases) {
    it(`${JSON.stringify(typed)} is ${stored ?? 'refused'}`, () => {
      assert.equal(parsePrice(typed), stored);
    });
  }
});

describe('priceError', () => {
  it('is quiet for an empty or readable price', () => {
    assert.equal(priceError(''), undefined);
    assert.equal(priceError('  '), undefined);
    assert.equal(priceError('45,50'), undefined);
  });
  it('asks again for anything else', () => {
    assert.equal(priceError('1.2.3'), PRICE_ERROR);
  });
});

it('cleanPriceInput keeps digits and separators', () => {
  assert.equal(cleanPriceInput('$1,234.50 '), '1,234.50');
});
