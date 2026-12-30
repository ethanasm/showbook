import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gateMove, isHeld, PAYWALL } from '../subscription-gate';

describe('isHeld', () => {
  const base = { signedIn: true, online: true, status: { state: 'none' as const } };

  it('holds an account that has to subscribe', () => {
    assert.equal(isHeld(base), true);
    assert.equal(isHeld({ ...base, status: { state: 'ended' } }), true);
    assert.equal(isHeld({ ...base, status: { state: 'trial' } }), false);
  });

  it('holds nobody while it is off, unknown, offline or signed out', () => {
    assert.equal(isHeld({ ...base, status: null }), false);
    assert.equal(isHeld({ ...base, status: undefined }), false);
    assert.equal(isHeld({ ...base, online: false }), false);
    assert.equal(isHeld({ ...base, signedIn: false }), false);
  });
});

describe('gateMove', () => {
  const base = { held: true, wasHeld: false, signedIn: true, pathname: '/me' };

  it('goes to the subscribe screen once, from anywhere', () => {
    assert.equal(gateMove(base), 'hold');
    assert.equal(gateMove({ ...base, pathname: PAYWALL }), null);
  });

  it('goes back into the app when it opens, but not from Settings or on sign-out', () => {
    const opened = { ...base, held: false, wasHeld: true, pathname: PAYWALL };
    assert.equal(gateMove(opened), 'release');
    assert.equal(gateMove({ ...opened, wasHeld: false }), null);
    assert.equal(gateMove({ ...opened, signedIn: false }), null);
  });
});
