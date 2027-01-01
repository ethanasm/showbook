import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSameArtistName } from '../utils/artist-name';

describe('isSameArtistName', () => {
  it('accepts other spellings of the same name', () => {
    for (const [a, b] of [
      ['RÜFÜS DU SOL', 'Rufus Du Sol'],
      ['Jason Isbell & the 400 Unit', 'Jason Isbell and The 400 Unit'],
      ['Fontaines D.C.', 'fontaines dc'],
      ['The National', 'National'],
      ['Florence + the Machine', 'Florence and The Machine'],
      ['Mø', 'MO'],
      ['!!!', ' !!! '],
      ['きのこ帝国', 'きのこ帝国'],
    ] as const) {
      assert.equal(isSameArtistName(a, b), true, `${a} / ${b}`);
    }
  });

  it('refuses a different name', () => {
    for (const [a, b] of [
      ['Syd', 'Wilco'],
      ['Jeff Arcuri', 'Shane Gillis'],
      ['Syd', 'Syd Arthur'],
      ['!!!', '???'],
      ['きのこ帝国', 'サカナクション'],
    ] as const) {
      assert.equal(isSameArtistName(a, b), false, `${a} / ${b}`);
    }
  });
});
