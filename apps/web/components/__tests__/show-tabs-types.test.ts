/**
 * Unit suite for the show-tabs URL routing. Pure
 * helpers exercised in isolation; the JSX renderer tests live
 * alongside the components.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isHypePlaylistVisible,
  parseShowTab,
  SHOW_TAB_KEYS,
} from '../show-tabs/types';

describe('parseShowTab', () => {
  test('returns "overview" for null', () => {
    assert.equal(parseShowTab(null), 'overview');
  });
  test('returns "overview" for undefined', () => {
    assert.equal(parseShowTab(undefined), 'overview');
  });
  test('returns "overview" for empty string', () => {
    assert.equal(parseShowTab(''), 'overview');
  });
  test('returns "overview" for unknown tab values', () => {
    assert.equal(parseShowTab('not-a-real-tab'), 'overview');
  });
  test('round-trips every canonical tab key', () => {
    for (const key of SHOW_TAB_KEYS) {
      assert.equal(parseShowTab(key), key);
    }
  });
  test('is case-sensitive (URLs are lowercase by convention)', () => {
    // "Setlist" with capital S should not match — URLs use lowercase.
    assert.equal(parseShowTab('Setlist'), 'overview');
  });
});

describe('SHOW_TAB_KEYS', () => {
  test('order is fixed: overview / setlist / media / notes', () => {
    assert.deepEqual([...SHOW_TAB_KEYS], ['overview', 'setlist', 'media', 'notes']);
  });
});

describe('isHypePlaylistVisible — SI-05', () => {
  test('pre-show: stable + theatrical render the hype card', () => {
    for (const style of ['stable', 'theatrical']) {
      assert.equal(
        isHypePlaylistVisible({
          isPast: false,
          setlistStyle: style,
          musicEnabled: true,
        }),
        true,
        `${style} should render the hype card pre-show`,
      );
    }
  });
  test('pre-show: rotating is hidden (model cannot pick 25 confident songs)', () => {
    assert.equal(
      isHypePlaylistVisible({
        isPast: false,
        setlistStyle: 'rotating',
        musicEnabled: true,
      }),
      false,
    );
  });
  test('pre-show: improvised is hidden (same SI-05 reasoning as rotating)', () => {
    assert.equal(
      isHypePlaylistVisible({
        isPast: false,
        setlistStyle: 'improvised',
        musicEnabled: true,
      }),
      false,
    );
  });
  test('post-show: every style renders the heard card (deterministic from actual setlist)', () => {
    for (const style of ['stable', 'rotating', 'theatrical', 'improvised', 'cold']) {
      assert.equal(
        isHypePlaylistVisible({
          isPast: true,
          setlistStyle: style,
          musicEnabled: true,
        }),
        true,
        `${style} should render the heard card post-show`,
      );
    }
  });
  test('without the Spotify switch neither card renders, pre-show or post-show', () => {
    for (const isPast of [false, true]) {
      for (const style of ['stable', 'rotating', 'theatrical', 'improvised', 'cold']) {
        assert.equal(
          isHypePlaylistVisible({ isPast, setlistStyle: style, musicEnabled: false }),
          false,
          `${style} (isPast=${isPast}) must hide the Spotify export card`,
        );
      }
    }
  });
});
