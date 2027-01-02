import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { SHOW_TAB_KEYS, parseShowTab } from '../setlist-intel/tab-routing';

describe('SHOW_TAB_KEYS', () => {
  it('renders the fixed order Overview / Setlist / Media / Notes', () => {
    assert.deepEqual([...SHOW_TAB_KEYS], [
      'overview',
      'setlist',
      'media',
      'notes',
    ]);
  });
});

describe('parseShowTab', () => {
  it('falls back to overview for missing / unknown values', () => {
    assert.equal(parseShowTab(null), 'overview');
    assert.equal(parseShowTab(undefined), 'overview');
    assert.equal(parseShowTab(''), 'overview');
    assert.equal(parseShowTab('songs'), 'overview');
  });

  it('returns the canonical key for valid inputs', () => {
    assert.equal(parseShowTab('setlist'), 'setlist');
    assert.equal(parseShowTab('media'), 'media');
    assert.equal(parseShowTab('notes'), 'notes');
    assert.equal(parseShowTab('overview'), 'overview');
  });
});
