import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { _resetLazyMisses, recentlyMissed, rememberMiss } from '../lazy-miss-cache';

const HOUR = 60 * 60 * 1000;

describe('lazy-miss-cache', () => {
  beforeEach(() => _resetLazyMisses());

  it('reports nothing until a miss is remembered', () => {
    assert.equal(recentlyMissed('performer:1'), false);
    rememberMiss('performer:1');
    assert.equal(recentlyMissed('performer:1'), true);
    assert.equal(recentlyMissed('performer:2'), false);
  });

  it('forgets a miss after 24 hours so a new match can be found', () => {
    const t0 = 1_700_000_000_000;
    rememberMiss('show:9', t0);
    assert.equal(recentlyMissed('show:9', t0 + 23 * HOUR), true);
    assert.equal(recentlyMissed('show:9', t0 + 24 * HOUR), false);
    // The expired entry is gone, not merely hidden.
    assert.equal(recentlyMissed('show:9', t0), false);
  });

  it('a repeated miss restarts the clock', () => {
    const t0 = 1_700_000_000_000;
    rememberMiss('performer:1', t0);
    rememberMiss('performer:1', t0 + 20 * HOUR);
    assert.equal(recentlyMissed('performer:1', t0 + 30 * HOUR), true);
  });

  it('holds at most 5,000 keys, dropping the oldest', () => {
    for (let i = 0; i < 5_000; i++) rememberMiss(`k${i}`);
    rememberMiss('k0'); // refreshed, so k1 is now the oldest
    rememberMiss('one-more');
    assert.equal(recentlyMissed('k1'), false);
    assert.equal(recentlyMissed('k0'), true);
    assert.equal(recentlyMissed('k2'), true);
    assert.equal(recentlyMissed('one-more'), true);
  });
});
