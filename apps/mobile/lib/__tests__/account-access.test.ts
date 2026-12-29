/**
 * Per-account feature switches (Gmail import, Spotify), client side.
 * The helpers decide what is hidden; the server does the refusing.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  FEATURE_OFF_COPY,
  NO_ACCESS,
  appleMusicSearchUrl,
  enabledMusicServices,
  musicServiceList,
  accessFromQuery,
  NOT_ENABLED_REASON,
  describeSpotifyRedirectError,
  featureErrorText,
  featureGateState,
  isFeatureOffError,
  parseSpotifyRedirect,
  resolveAccountAccess,
  withAccess,
} from '../account-access';

function trpcError(message: string, code?: string): Error {
  return Object.assign(new Error(message), code ? { data: { code } } : {});
}

describe('resolveAccountAccess', () => {
  it('offers nothing before an answer exists', () => {
    assert.deepEqual(resolveAccountAccess(undefined), NO_ACCESS);
    assert.deepEqual(resolveAccountAccess(null), NO_ACCESS);
    assert.equal(NO_ACCESS.loaded, false);
  });

  it('reads the two switches from a live or cached answer', () => {
    assert.deepEqual(resolveAccountAccess({ gmail: true, spotify: false }), {
      gmail: true,
      spotify: false,
      appleMusic: false,
      loaded: true,
    });
    assert.deepEqual(resolveAccountAccess({ gmail: false, spotify: true }), {
      gmail: false,
      spotify: true,
      appleMusic: false,
      loaded: true,
    });
  });

  it('treats anything that is not an explicit true as off', () => {
    assert.deepEqual(resolveAccountAccess({ gmail: 'yes', spotify: 1 }), {
      gmail: false,
      spotify: false,
      appleMusic: false,
      loaded: true,
    });
    assert.deepEqual(resolveAccountAccess({}), { gmail: false, spotify: false, appleMusic: false, loaded: true });
    assert.deepEqual(resolveAccountAccess('true'), NO_ACCESS);
  });
});

describe('isFeatureOffError', () => {
  it('matches the FORBIDDEN each gated procedure answers', () => {
    const gmail = trpcError('Gmail import is not enabled for this account.', 'FORBIDDEN');
    const spotify = trpcError('Spotify is not enabled for this account.', 'FORBIDDEN');
    assert.equal(isFeatureOffError(gmail, 'gmail'), true);
    assert.equal(isFeatureOffError(spotify, 'spotify'), true);
    assert.equal(isFeatureOffError(gmail, 'spotify'), false);
    assert.equal(isFeatureOffError(spotify, 'gmail'), false);
  });

  it('ignores other FORBIDDEN errors and other codes', () => {
    assert.equal(isFeatureOffError(trpcError('Admins only', 'FORBIDDEN'), 'spotify'), false);
    assert.equal(
      isFeatureOffError(trpcError('Spotify is not enabled for this account.', 'BAD_REQUEST'), 'spotify'),
      false,
    );
    assert.equal(
      isFeatureOffError(trpcError('Spotify is not enabled for this account.'), 'spotify'),
      false,
    );
  });

  it('tolerates throwables that are not tRPC errors', () => {
    assert.equal(isFeatureOffError(null, 'gmail'), false);
    assert.equal(isFeatureOffError('boom', 'gmail'), false);
    assert.equal(isFeatureOffError({ data: 'FORBIDDEN' }, 'gmail'), false);
    assert.equal(isFeatureOffError({ data: { code: 'FORBIDDEN' }, message: 7 }, 'gmail'), false);
  });
});

describe('featureErrorText', () => {
  it('uses the switch line for a switch-off error', () => {
    const err = trpcError('Spotify is not enabled for this account.', 'FORBIDDEN');
    assert.equal(featureErrorText(err, 'spotify'), FEATURE_OFF_COPY.spotify);
  });

  it('passes other messages through', () => {
    assert.equal(featureErrorText(new Error('Spotify timed out'), 'spotify'), 'Spotify timed out');
    assert.equal(featureErrorText('boom', 'gmail'), 'boom');
    assert.equal(featureErrorText(undefined, 'gmail'), 'Failed');
  });
});

describe('withAccess', () => {
  const rows = [
    { id: 'add', feature: null },
    { id: 'gmail', feature: 'gmail' as const },
    { id: 'spotify', feature: 'spotify' as const },
  ];
  const ids = (access: Parameters<typeof withAccess>[1]): string[] =>
    withAccess(rows, access, (r) => r.feature).map((r) => r.id);

  it('keeps ungated rows and the rows whose switch is on', () => {
    assert.deepEqual(ids({ gmail: true, spotify: true, appleMusic: false }), ['add', 'gmail', 'spotify']);
    assert.deepEqual(ids({ gmail: true, spotify: false, appleMusic: false }), ['add', 'gmail']);
    assert.deepEqual(ids({ gmail: false, spotify: true, appleMusic: false }), ['add', 'spotify']);
  });

  it('drops every gated row before the answer is in', () => {
    assert.deepEqual(ids(NO_ACCESS), ['add']);
  });
});

describe('featureGateState', () => {
  it('is on when the switch is on, online or not', () => {
    const access = resolveAccountAccess({ gmail: true, spotify: false });
    assert.equal(featureGateState(access, 'gmail', true), 'on');
    assert.equal(featureGateState(access, 'gmail', false), 'on');
  });

  it('is off once the answer says so, including a cached answer offline', () => {
    const access = resolveAccountAccess({ gmail: true, spotify: false });
    assert.equal(featureGateState(access, 'spotify', true), 'off');
    assert.equal(featureGateState(access, 'spotify', false), 'off');
  });

  it('is loading while asking and offline when nothing is cached', () => {
    assert.equal(featureGateState(NO_ACCESS, 'gmail', true), 'loading');
    assert.equal(featureGateState(NO_ACCESS, 'gmail', false), 'offline');
  });

  it('is an error, not an endless spinner, when the request failed with nothing cached', () => {
    const failed = accessFromQuery({ data: undefined, isError: true });
    assert.equal(featureGateState(failed, 'spotify', true), 'error');
    // Offline still wins: the screen shows its own offline state.
    assert.equal(featureGateState(failed, 'gmail', false), 'offline');
  });

  it('never opens the Spotify screen offline without an answer', () => {
    assert.equal(featureGateState(NO_ACCESS, 'spotify', false), 'error');
  });
});

describe('accessFromQuery', () => {
  it('marks a failure only when there is no answer at all', () => {
    assert.deepEqual(accessFromQuery({ data: undefined, isError: false }), NO_ACCESS);
    assert.deepEqual(accessFromQuery({ data: undefined, isError: true }), {
      ...NO_ACCESS,
      failed: true,
    });
  });

  it('keeps a cached answer when a refetch fails', () => {
    assert.deepEqual(accessFromQuery({ data: { gmail: true, spotify: true }, isError: true }), {
      gmail: true,
      spotify: true,
      appleMusic: false,
      loaded: true,
    });
  });
});

describe('music services', () => {
  it('lists the enabled ones in display order, by name', () => {
    const both = enabledMusicServices(resolveAccountAccess({ appleMusic: true, spotify: true }));
    assert.deepEqual(both, ['spotify', 'appleMusic']);
    assert.equal(musicServiceList(both), 'Spotify or Apple Music');
    assert.equal(musicServiceList(['appleMusic']), 'Apple Music');
    assert.equal(musicServiceList([]), '');
  });

  it('escapes the Apple Music search term', () => {
    assert.equal(
      appleMusicSearchUrl('Simon & Garfunkel'),
      'https://music.apple.com/search?term=Simon%20%26%20Garfunkel',
    );
  });

  it('reads the Apple Music refusal', () => {
    const err = trpcError('Apple Music is not enabled for this account.', 'FORBIDDEN');
    assert.equal(isFeatureOffError(err, 'appleMusic'), true);
    assert.equal(isFeatureOffError(err, 'spotify'), false);
  });
});

describe('parseSpotifyRedirect', () => {
  it('returns the claim for the app to hand back', () => {
    assert.deepEqual(parseSpotifyRedirect('showbook://spotify/connected?status=ok&claim=a-b_c'), {
      status: 'ok',
      claim: 'a-b_c',
    });
  });

  it('reads a successful connect', () => {
    assert.deepEqual(parseSpotifyRedirect('showbook://spotify/connected?status=ok'), {
      status: 'ok',
      claim: null,
    });
  });

  it('reads the error reason', () => {
    assert.deepEqual(
      parseSpotifyRedirect('showbook://spotify/connected?status=error&reason=not_enabled'),
      { status: 'error', reason: 'not_enabled' },
    );
    assert.deepEqual(parseSpotifyRedirect('showbook://spotify/connected/?status=error'), {
      status: 'error',
      reason: 'unknown',
    });
  });

  it('returns null when there is no status to read', () => {
    assert.equal(parseSpotifyRedirect(null), null);
    assert.equal(parseSpotifyRedirect(undefined), null);
    assert.equal(parseSpotifyRedirect(''), null);
    assert.equal(parseSpotifyRedirect('showbook://spotify/connected'), null);
    assert.equal(parseSpotifyRedirect('showbook://spotify/connected?status=maybe'), null);
  });
});

describe('describeSpotifyRedirectError', () => {
  it('maps not_enabled to the Spotify switch line', () => {
    assert.equal(describeSpotifyRedirectError(NOT_ENABLED_REASON), FEATURE_OFF_COPY.spotify);
    assert.equal(FEATURE_OFF_COPY.spotify, "This isn't available on this account.");
    assert.equal(FEATURE_OFF_COPY.gmail, 'Gmail import is not turned on for this account.');
  });

  it('maps a denied consent and falls back otherwise', () => {
    assert.equal(describeSpotifyRedirectError('access_denied'), 'Spotify connection canceled.');
    assert.equal(
      describeSpotifyRedirectError('state_mismatch'),
      'Spotify connection failed. Try again.',
    );
  });
});
