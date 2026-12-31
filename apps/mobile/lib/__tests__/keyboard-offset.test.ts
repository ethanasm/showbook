import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keyboardOffset } from '../keyboard-offset';

const base = {
  os: 'ios',
  modal: false,
  bannerOffset: 0,
  windowHeight: 956,
  rootHeight: 956,
  headerBottom: 130,
};

describe('keyboardOffset', () => {
  it('counts the header above the avoiding view', () => {
    assert.equal(keyboardOffset(base), 130);
  });
  it('adds a banner that pushes the screen down', () => {
    assert.equal(keyboardOffset({ ...base, bannerOffset: 90, rootHeight: 866 }), 220);
  });
  it('ignores the space a JS tab bar takes below a tab screen', () => {
    assert.equal(keyboardOffset({ ...base, rootHeight: 856 }), 130);
  });
  it('adds where an iOS modal sheet starts, not the banner under it', () => {
    assert.equal(
      keyboardOffset({ ...base, modal: true, bannerOffset: 90, rootHeight: 886, headerBottom: 60 }),
      130,
    );
  });
  it('leaves the sheet out until it has been laid out', () => {
    assert.equal(keyboardOffset({ ...base, modal: true, rootHeight: 0, headerBottom: 60 }), 60);
  });
  it('treats an Android modal as a full screen under the banner', () => {
    assert.equal(
      keyboardOffset({ ...base, os: 'android', modal: true, bannerOffset: 40, rootHeight: 500 }),
      170,
    );
  });
});
