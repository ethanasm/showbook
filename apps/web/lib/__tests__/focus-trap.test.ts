import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { focusableWithin, trapTab } from '../focus-trap';

function setup() {
  document.body.innerHTML = `
    <button id="outside">Outside</button>
    <div id="panel">
      <button id="close">Close</button>
      <button id="off" disabled>Off</button>
      <input id="search" />
      <button id="last">Last</button>
    </div>`;
  return document.getElementById('panel') as HTMLElement;
}

const tab = (shiftKey = false) =>
  new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });

describe('focus trap', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('skips disabled controls', () => {
    const ids = focusableWithin(setup()).map((el) => el.id);
    assert.deepEqual(ids, ['close', 'search', 'last']);
  });

  it('wraps Tab from the last control to the first', () => {
    const panel = setup();
    document.getElementById('last')!.focus();
    const e = tab();
    assert.equal(trapTab(e, panel), true);
    assert.equal(e.defaultPrevented, true);
    assert.equal(document.activeElement?.id, 'close');
  });

  it('wraps Shift+Tab from the first control to the last', () => {
    const panel = setup();
    document.getElementById('close')!.focus();
    assert.equal(trapTab(tab(true), panel), true);
    assert.equal(document.activeElement?.id, 'last');
  });

  it('leaves Tab between inner controls to the browser', () => {
    const panel = setup();
    document.getElementById('close')!.focus();
    const e = tab();
    assert.equal(trapTab(e, panel), false);
    assert.equal(e.defaultPrevented, false);
  });

  it('brings focus back when it has left the panel', () => {
    const panel = setup();
    document.getElementById('outside')!.focus();
    assert.equal(trapTab(tab(), panel), true);
    assert.equal(document.activeElement?.id, 'close');
  });

  it('ignores other keys', () => {
    const panel = setup();
    const e = new window.KeyboardEvent('keydown', { key: 'Enter' });
    assert.equal(trapTab(e, panel), false);
  });
});
