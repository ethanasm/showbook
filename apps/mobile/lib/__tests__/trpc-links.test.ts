/**
 * The mobile client's link split. A fake fetch answers `search.global`
 * immediately and `search.futureShows` after a delay standing in for the
 * Ticketmaster round-trip. Under the old single `httpBatchLink` both rode
 * one request and global resolved only when futureShows did.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTRPCUntypedClient } from '@trpc/client';
import superjson from 'superjson';
import { deviceTimeZone, TIME_ZONE_HEADER } from '@showbook/shared';
import { buildTrpcHttpLink } from '../trpc-links.js';

const TM_DELAY_MS = 300;

function ok(data: unknown) {
  return { result: { data: superjson.serialize(data) } };
}

function fakeServer() {
  const calls: string[] = [];
  const auth: Array<string | null> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    auth.push(new Headers(init?.headers).get('authorization'));
    const url = new URL(String(input));
    const paths = url.pathname.replace(/^\/api\/trpc\//, '').split(',');
    calls.push(paths.join(','));
    const slow = paths.some((p) => p === 'search.futureShows');
    if (slow) await new Promise((r) => setTimeout(r, TM_DELAY_MS));
    const body = url.searchParams.get('batch') === '1'
      ? paths.map((p) => ok(p))
      : ok(paths[0]);
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  return { calls, auth, fetchImpl };
}

describe('buildTrpcHttpLink (mobile)', () => {
  it('sends search.futureShows on its own request so search.global is not held back', async () => {
    const { calls, auth, fetchImpl } = fakeServer();
    const client = createTRPCUntypedClient({
      links: [buildTrpcHttpLink('http://test.local/api/trpc', () => ({ authorization: 'Bearer t' }), fetchImpl)],
    });

    const t0 = Date.now();
    let globalAt = 0;
    const global = client.query('search.global', { query: 'Wolf Parade' }).then((d) => {
      globalAt = Date.now() - t0;
      return d;
    });
    const future = client.query('search.futureShows', { query: 'Wolf Parade' });
    const [g, f] = await Promise.all([global, future]);

    assert.equal(g, 'search.global');
    assert.equal(f, 'search.futureShows');
    assert.deepEqual([...calls].sort(), ['search.futureShows', 'search.global']);
    assert.ok(globalAt < TM_DELAY_MS, `search.global resolved at ${globalAt}ms, behind the TM delay`);
    // The Bearer token must reach both the batched and the unbatched request.
    assert.deepEqual(auth, ['Bearer t', 'Bearer t']);
  });

  it('still batches local queries together', async () => {
    const { calls, fetchImpl } = fakeServer();
    const client = createTRPCUntypedClient({
      links: [buildTrpcHttpLink('http://test.local/api/trpc', () => ({ authorization: 'Bearer t' }), fetchImpl)],
    });
    await Promise.all([
      client.query('search.global', { query: 'x' }),
      client.query('shows.list', {}),
    ]);
    assert.deepEqual(calls, ['search.global,shows.list']);
  });

  it('tells the server the phone’s time zone on every request', async () => {
    const zones: Array<string | null> = [];
    const fake = fakeServer();
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      zones.push(new Headers(init?.headers).get(TIME_ZONE_HEADER));
      return fake.fetchImpl(input, init);
    }) as typeof fetch;
    const client = createTRPCUntypedClient({
      links: [buildTrpcHttpLink('http://test.local/api/trpc', () => ({}), fetchImpl)],
    });
    await Promise.all([client.query('shows.list', {}), client.query('search.futureShows', {})]);
    assert.deepEqual(zones, [deviceTimeZone(), deviceTimeZone()]);
    assert.ok(zones[0]);
  });
});
