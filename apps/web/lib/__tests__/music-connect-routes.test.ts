/**
 * The server side of connecting Spotify and Apple Music: who a request is
 * for, and that the phone's browser only ever gets a sealed claim back.
 */

import { before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest, type NextResponse } from 'next/server';

const ORIGIN = 'https://showbook.test';

let sessionUser: string | null = null;
let features: Record<string, boolean> = {};
let persistError: Error | null = null;
let persisted: unknown[] = [];
let exchanged = 0;
let limited = false;

class AppleMusicError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
class SpotifyError extends AppleMusicError {}

mock.module('@/auth', {
  namedExports: {
    auth: async () => (sessionUser ? { user: { id: sessionUser } } : null),
  },
});
mock.module('@showbook/api', {
  namedExports: {
    AppleMusicError,
    SpotifyError,
    SPOTIFY_SCOPE_STRING: 'user-follow-read',
    browserDeveloperToken: (origin: string) => `dev-token for ${origin}`,
    isRateLimited: () => limited,
    exchangeAuthorizationCode: async () => {
      exchanged += 1;
      return { accessToken: 'a' };
    },
    getCurrentUser: async () => ({ id: 'sp' }),
    mintConnectClaim: (service: string, userId: string, credential: string) =>
      `claim.${service}.${userId}.${credential}`,
    persistAppleMusicToken: async (...args: unknown[]) => {
      if (persistError) throw persistError;
      persisted.push(args);
    },
    persistInitialToken: async (args: unknown) => {
      persisted.push(args);
    },
    readConnectTicket: (service: string, ticket: string) =>
      ticket.startsWith(`${service}:`) ? ticket.slice(service.length + 1) : null,
    userHasFeature: async (_userId: string, feature: string) => features[feature] === true,
  },
});

process.env.NEXTAUTH_URL = ORIGIN;
process.env.SPOTIFY_CLIENT_ID = 'client';

let appleSession: (request: NextRequest) => Promise<Response>;
let appleConnect: (request: NextRequest) => Promise<Response>;
let spotifyStart: (request: NextRequest) => Promise<NextResponse>;
let spotifyCallback: (request: NextRequest) => Promise<NextResponse>;

before(async () => {
  ({ POST: appleSession } = await import('../../app/api/apple-music/session/route'));
  ({ POST: appleConnect } = await import('../../app/api/apple-music/connect/route'));
  ({ GET: spotifyStart } = await import('../../app/api/spotify/route'));
  ({ GET: spotifyCallback } = await import('../../app/api/spotify/callback/route'));
});

beforeEach(() => {
  sessionUser = null;
  features = { spotify: true, appleMusic: true };
  persistError = null;
  persisted = [];
  exchanged = 0;
  limited = false;
});

function post(body: unknown, origin: string | null = ORIGIN): NextRequest {
  return new NextRequest(`${ORIGIN}/api/apple-music/connect`, {
    method: 'POST',
    headers: origin ? { origin } : {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('Apple Music connect', () => {
  it('gives the signed-in user a developer token for our origin', async () => {
    sessionUser = 'u1';
    const response = await appleSession(post({}));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { developerToken: `dev-token for ${ORIGIN}` });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  it('refuses another origin, even with a session', async () => {
    sessionUser = 'u1';
    for (const origin of [null, 'https://elsewhere.test']) {
      assert.equal((await appleConnect(post({ userToken: 't' }, origin))).status, 403);
    }
    assert.equal(persisted.length, 0);
  });

  it('refuses without a session or a valid ticket', async () => {
    assert.equal((await appleSession(post({}))).status, 401);
    assert.equal((await appleSession(post('not json'))).status, 401);
    // A bad ticket doesn't fall back to whoever is signed in there.
    sessionUser = 'u1';
    assert.equal((await appleSession(post({ ticket: 'spotify:u2' }))).status, 401);
  });

  it('refuses an account with Apple Music off', async () => {
    sessionUser = 'u1';
    features.appleMusic = false;
    const response = await appleSession(post({}));
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'not_enabled' });
  });

  it('limits how often one account can call', async () => {
    sessionUser = 'u1';
    limited = true;
    assert.equal((await appleSession(post({}))).status, 429);
  });

  it('stops reading an oversized body', async () => {
    sessionUser = 'u1';
    const response = await appleConnect(post({ userToken: 't'.repeat(20_000) }));
    assert.equal(response.status, 413);
    assert.equal(persisted.length, 0);
  });

  it('stores the token for a web session', async () => {
    sessionUser = 'u1';
    assert.equal((await appleConnect(post({ userToken: 't' }))).status, 200);
    assert.deepEqual(persisted, [['u1', 't']]);
  });

  it('stores nothing for a ticket and returns a claim for its account', async () => {
    sessionUser = 'someone-else';
    const response = await appleConnect(post({ userToken: 't', ticket: 'apple_music:u2' }));
    assert.deepEqual(await response.json(), { claim: 'claim.apple_music.u2.t' });
    assert.equal(persisted.length, 0);
  });

  it('says whether Apple refused or could not be reached', async () => {
    sessionUser = 'u1';
    assert.equal((await appleConnect(post({}))).status, 400);
    persistError = new AppleMusicError('no', 403);
    assert.deepEqual(await (await appleConnect(post({ userToken: 't' }))).json(), {
      error: 'refused',
    });
    persistError = new AppleMusicError('down', 0);
    assert.equal((await appleConnect(post({ userToken: 't' }))).status, 502);
  });

  it("takes a report that Apple's window failed, and stores nothing", async () => {
    assert.equal((await appleConnect(post({ failure: 'no_answer' }))).status, 401);
    const response = await appleConnect(post({ ticket: 'apple_music:u1', failure: 'no_answer' }));
    assert.deepEqual(await response.json(), { ok: true });
    sessionUser = 'u1';
    assert.equal((await appleConnect(post({ failure: 'anything else' }))).status, 400);
    assert.equal(persisted.length, 0);
  });
});

describe('Spotify connect from the app', () => {
  const start = (query: string) =>
    spotifyStart(new NextRequest(`${ORIGIN}/api/spotify?${query}`));
  const callback = (cookies: Record<string, string>) =>
    spotifyCallback(
      new NextRequest(`${ORIGIN}/api/spotify/callback?code=the-code&state=s`, {
        headers: {
          cookie: Object.entries({ spotify_oauth_state: 's', ...cookies })
            .map(([name, value]) => `${name}=${value}`)
            .join('; '),
        },
      }),
    );

  it('starts from a ticket, without a session', async () => {
    const response = await start('mode=mobile&ticket=spotify:u1');
    assert.match(response.headers.get('location') ?? '', /^https:\/\/accounts\.spotify\.com\//);
    const cookie = response.cookies.get('spotify_oauth_ticket');
    assert.equal(cookie?.value, 'spotify:u1');
    assert.equal(cookie?.httpOnly, true);
  });

  it('returns to the app when the ticket is bad or Spotify is off', async () => {
    const reason = async (query: string) =>
      new URL((await start(query)).headers.get('location')!).searchParams.get('reason');
    assert.equal(await reason('mode=mobile&ticket=apple_music:u1'), 'session_missing');
    assert.equal(await reason('mode=mobile'), 'session_missing');
    features.spotify = false;
    assert.equal(await reason('mode=mobile&ticket=spotify:u1'), 'not_enabled');
  });

  it('ignores a ticket outside the mobile flow', async () => {
    assert.equal((await start('ticket=spotify:u1')).status, 401);
  });

  it('seals the code for the ticket account instead of exchanging it', async () => {
    sessionUser = 'someone-else';
    const response = await callback({
      spotify_oauth_mode: 'mobile',
      spotify_oauth_ticket: 'spotify%3Au1',
    });
    const location = new URL(response.headers.get('location')!);
    assert.equal(location.protocol, 'showbook:');
    assert.equal(location.searchParams.get('status'), 'ok');
    assert.equal(location.searchParams.get('claim'), 'claim.spotify.u1.the-code');
    assert.equal(exchanged, 0);
    assert.equal(persisted.length, 0);
    assert.equal(response.cookies.get('spotify_oauth_ticket')?.value, '');
  });

  it('still stores directly for an app that sends no ticket but has a session', async () => {
    sessionUser = 'u1';
    const response = await callback({ spotify_oauth_mode: 'mobile' });
    const location = new URL(response.headers.get('location')!);
    assert.equal(location.searchParams.get('claim'), null);
    assert.equal(exchanged, 1);
    assert.equal(persisted.length, 1);
  });
});
