import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio } from '../contrast';

describe('contrastRatio', () => {
  it('black on white is 21', () => {
    assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF') * 100) / 100, 21);
  });

  it('is symmetric', () => {
    assert.equal(contrastRatio('#14151A', '#FFD166'), contrastRatio('#FFD166', '#14151A'));
  });

  it('identical colours are 1', () => {
    assert.equal(contrastRatio('#777777', '#777777'), 1);
  });

  it('accepts #RGB shorthand and lowercase', () => {
    assert.equal(contrastRatio('#fff', '#000'), contrastRatio('#FFFFFF', '#000000'));
  });

  it('matches a known mid-grey value (#767676 on white is about 4.54)', () => {
    const r = contrastRatio('#767676', '#FFFFFF');
    assert.ok(r > 4.5 && r < 4.6, String(r));
  });

  it('throws on non-hex input', () => {
    assert.throws(() => contrastRatio('rgba(0,0,0,1)', '#FFFFFF'));
    assert.throws(() => contrastRatio('#12345', '#FFFFFF'));
  });
});
