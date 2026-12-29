/** A stand-in for api.music.apple.com, with a throwaway signing key. */

import { generateKeyPairSync, verify } from 'node:crypto';
import { __resetAppleMusicForTests } from '../apple-music';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

export const APPLE_ENV = {
  APPLE_MUSIC_TEAM_ID: 'TEAM123456',
  APPLE_MUSIC_KEY_ID: 'KEY1234567',
  APPLE_MUSIC_PRIVATE_KEY: Buffer.from(pem).toString('base64'),
};
export const APPLE_PEM = pem;

export function decodeDeveloperToken(token: string): {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  valid: boolean;
} {
  const [header, payload, signature] = token.split('.') as [string, string, string];
  const parse = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());
  return {
    header: parse(header),
    payload: parse(payload),
    valid: verify(
      'sha256',
      Buffer.from(`${header}.${payload}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  };
}

export interface AppleCall {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: unknown;
}

/** Return a body for 200, a number for that status, or throw. */
export type AppleHandler = (call: AppleCall) => unknown;

/**
 * Point `fetch` and the env at the stand-in. Call `restore` afterwards.
 * `attractions` answers a Ticketmaster artist search with names, or throws.
 */
export function installFakeAppleMusic(
  handler: AppleHandler,
  attractions?: (keyword: string) => string[],
): {
  calls: AppleCall[];
  restore: () => void;
} {
  const calls: AppleCall[] = [];
  const origFetch = globalThis.fetch;
  const env = { ...APPLE_ENV, TICKETMASTER_API_KEY: 'tm-test' };
  const origEnv = Object.keys(env).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, env);
  __resetAppleMusicForTests();
  globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    if (attractions && url.pathname.endsWith('/attractions.json')) {
      const names = attractions(url.searchParams.get('keyword') ?? '');
      return Response.json({
        _embedded: { attractions: names.map((name) => ({ id: `tm-${name}`, name })) },
      });
    }
    if (url.origin !== 'https://api.music.apple.com') {
      throw new Error(`unexpected request to ${url.origin}`);
    }
    const call: AppleCall = {
      method: init.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : null,
    };
    calls.push(call);
    const answer = await handler(call);
    if (typeof answer === 'number') {
      return new Response(answer === 202 ? null : '{}', { status: answer });
    }
    return new Response(JSON.stringify(answer), { status: 200 });
  }) as typeof globalThis.fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = origFetch;
      for (const [name, value] of origEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      __resetAppleMusicForTests();
    },
  };
}

export function appleSong(id: string, name: string, artistName: string, playable = true) {
  return {
    id,
    attributes: {
      name,
      artistName,
      durationInMillis: 200_000,
      ...(playable ? { playParams: { id } } : {}),
    },
  };
}
