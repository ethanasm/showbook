import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FEATURE_OFF_COPY,
  NO_ACCESS,
  NOT_ENABLED_REASON,
  formatCountOfLimit,
  formatSpendOfCap,
  formatUsd,
  isFeatureOffError,
  isNotEnabledReason,
  resolveAccountAccess,
  withAccess,
} from '../account-access';

describe('resolveAccountAccess', () => {
  it('hides everything until the query answers', () => {
    assert.deepEqual(resolveAccountAccess(undefined), NO_ACCESS);
    assert.deepEqual(resolveAccountAccess(null), NO_ACCESS);
    assert.deepEqual(resolveAccountAccess('yes'), NO_ACCESS);
    assert.equal(NO_ACCESS.loaded, false);
  });

  it('reads the two switches once loaded', () => {
    assert.deepEqual(resolveAccountAccess({ gmail: true, spotify: false, appleMusic: false }), {
      gmail: true,
      spotify: false,
      appleMusic: false,
      loaded: true,
    });
    assert.deepEqual(resolveAccountAccess({ gmail: false, spotify: true, appleMusic: false }), {
      gmail: false,
      spotify: true,
      appleMusic: false,
      loaded: true,
    });
  });

  it('treats anything but an explicit true as off', () => {
    assert.deepEqual(resolveAccountAccess({ gmail: 'true', spotify: 1 }), {
      gmail: false,
      spotify: false,
      appleMusic: false,
      loaded: true,
    });
    assert.deepEqual(resolveAccountAccess({}), { gmail: false, spotify: false, appleMusic: false, loaded: true });
  });
});

describe('not-enabled refusals', () => {
  it('recognises the OAuth reason', () => {
    assert.equal(NOT_ENABLED_REASON, 'not_enabled');
    assert.equal(isNotEnabledReason('not_enabled'), true);
    assert.equal(isNotEnabledReason('access_denied'), false);
    assert.equal(isNotEnabledReason(undefined), false);
  });

  it('recognises the tRPC FORBIDDEN for each feature', () => {
    const gmail = Object.assign(new Error('Gmail import is not enabled for this account.'), {
      data: { code: 'FORBIDDEN' },
    });
    const spotify = Object.assign(new Error('Spotify is not enabled for this account.'), {
      data: { code: 'FORBIDDEN' },
    });
    assert.equal(isFeatureOffError(gmail, 'gmail'), true);
    assert.equal(isFeatureOffError(gmail, 'spotify'), false);
    assert.equal(isFeatureOffError(spotify, 'spotify'), true);
    assert.equal(isFeatureOffError(spotify, 'gmail'), false);
  });

  it('ignores other errors, including the admin-only FORBIDDEN', () => {
    const adminOnly = Object.assign(new Error('Admin only'), { data: { code: 'FORBIDDEN' } });
    const wrongCode = Object.assign(new Error('Spotify is not enabled for this account.'), {
      data: { code: 'UNAUTHORIZED' },
    });
    assert.equal(isFeatureOffError(adminOnly, 'spotify'), false);
    assert.equal(isFeatureOffError(wrongCode, 'spotify'), false);
    assert.equal(isFeatureOffError(new Error('Spotify is not enabled'), 'spotify'), false);
    assert.equal(isFeatureOffError({ data: { code: 'FORBIDDEN' } }, 'gmail'), false);
    assert.equal(isFeatureOffError(null, 'gmail'), false);
    assert.equal(isFeatureOffError('FORBIDDEN', 'gmail'), false);
  });

  it('has one plain line per feature', () => {
    assert.equal(FEATURE_OFF_COPY.gmail, 'Gmail import is not turned on for this account.');
    assert.equal(FEATURE_OFF_COPY.spotify, "Spotify isn't available on this account.");
  });
});

describe('withAccess', () => {
  const items = [
    { id: 'gmail', feature: 'gmail' as const },
    { id: 'setlistfm', feature: null },
    { id: 'spotify', feature: 'spotify' as const },
  ];
  const ids = (access: Parameters<typeof withAccess>[1]) =>
    withAccess(items, access, (i) => i.feature).map((i) => i.id);

  it('keeps ungated rows and the rows whose switch is on', () => {
    assert.deepEqual(ids({ gmail: true, spotify: true, appleMusic: false }), ['gmail', 'setlistfm', 'spotify']);
    assert.deepEqual(ids({ gmail: true, spotify: false, appleMusic: false }), ['gmail', 'setlistfm']);
    assert.deepEqual(ids({ gmail: false, spotify: true, appleMusic: false }), ['setlistfm', 'spotify']);
    assert.deepEqual(ids(NO_ACCESS), ['setlistfm']);
  });
});

describe('admin Users panel formatting', () => {
  it('formats dollars to cents', () => {
    assert.equal(formatUsd(0.42), '$0.42');
    assert.equal(formatUsd(2), '$2.00');
    assert.equal(formatUsd(0), '$0.00');
    assert.equal(formatUsd(0.004), '$0.00');
  });

  it('never prints a negative or non-finite amount', () => {
    assert.equal(formatUsd(-1), '$0.00');
    assert.equal(formatUsd(Number.NaN), '$0.00');
    assert.equal(formatUsd(Number.POSITIVE_INFINITY), '$0.00');
  });

  it('formats spend against the cap and counts against limits', () => {
    assert.equal(formatSpendOfCap(0.42, 2), '$0.42 of $2.00');
    assert.equal(formatCountOfLimit(3, 5), '3 of 5');
    assert.equal(formatCountOfLimit(12, 100), '12 of 100');
  });
});
