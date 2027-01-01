/**
 * The mobile client's link split. A fake fetch answers `search.global`
 * immediately and `search.futureShows` only when the test lets it, standing
 * in for the Ticketmaster round-trip. Under the old single `httpBatchLink` both rode
 * one request and global resolved only when futureShows did. The test holds the
 * answer instead of timing it, so a slow machine can't fail it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createTRPCUntypedClient } from '@trpc/client';
import superjson from 'superjson';
import { deviceTimeZone, TIME_ZONE_HEADER } from '@showbook/shared';
import { buildTrpcHttpLinks } from '../trpc-links.js';

function ok(data: unknown) {
  return { result: { data: superjson.serialize(data) } };
}

function fakeServer(ticketmaster: Promise<void> = Promise.resolve()) {
  const calls: string[] = [];
  const auth: Array<string | null> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    auth.push(new Headers(init?.headers).get('authorization'));
    const url = new URL(String(input));
    const paths = url.pathname.replace(/^\/api\/trpc\//, '').split(',');
    calls.push(paths.join(','));
    const slow = paths.some((p) => p === 'search.futureShows');
    if (slow) await ticketmaster;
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

describe('buildTrpcHttpLinks (mobile)', () => {
  it('sends search.futureShows on its own request so search.global is not held back', async () => {
    let answerTicketmaster = () => {};
    const ticketmaster = new Promise<void>((resolve) => {
      answerTicketmaster = resolve;
    });
    const { calls, auth, fetchImpl } = fakeServer(ticketmaster);
    const client = createTRPCUntypedClient({
      links: buildTrpcHttpLinks('http://test.local/api/trpc', () => 't', fetchImpl),
    });

    const global = client.query('search.global', { query: 'Wolf Parade' });
    const future = client.query('search.futureShows', { query: 'Wolf Parade' });

    // Sharing a request with futureShows would leave this waiting for good,
    // which node:test reports as a failure.
    assert.equal(await global, 'search.global');
    answerTicketmaster();
    assert.equal(await future, 'search.futureShows');
    assert.deepEqual([...calls].sort(), ['search.futureShows', 'search.global']);
    // The Bearer token must reach both the batched and the unbatched request.
    assert.deepEqual(auth, ['Bearer t', 'Bearer t']);
  });

  it('still batches local queries together', async () => {
    const { calls, fetchImpl } = fakeServer();
    const client = createTRPCUntypedClient({
      links: buildTrpcHttpLinks('http://test.local/api/trpc', () => 't', fetchImpl),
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
      links: buildTrpcHttpLinks('http://test.local/api/trpc', () => null, fetchImpl),
    });
    await Promise.all([client.query('shows.list', {}), client.query('search.futureShows', {})]);
    assert.deepEqual(zones, [deviceTimeZone(), deviceTimeZone()]);
    assert.ok(zones[0]);
  });

  it('sends nothing until the saved session has been read', async () => {
    let read = (_: string) => {};
    const saved = new Promise<string>((resolve) => {
      read = resolve;
    });
    const { auth, fetchImpl } = fakeServer();
    const client = createTRPCUntypedClient({
      links: buildTrpcHttpLinks('http://test.local/api/trpc', () => saved, fetchImpl),
    });
    const answers = Promise.all([client.query('shows.detail'), client.query('search.futureShows')]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(auth, []);
    read('t');
    await answers;
    assert.deepEqual(auth, ['Bearer t', 'Bearer t']);
  });

  it('keeps a request with the person who made it when someone else signs in', async () => {
    const { auth, fetchImpl } = fakeServer();
    let token: string | null = 'ana';
    const client = createTRPCUntypedClient({
      links: buildTrpcHttpLinks('http://test.local/api/trpc', () => token, fetchImpl),
    });
    const made = [client.mutation('shows.create', { id: '1' }), client.query('search.futureShows')];
    token = 'ben';
    await Promise.all(made);
    await client.query('shows.list', {});
    assert.deepEqual(auth, ['Bearer ana', 'Bearer ana', 'Bearer ben']);
  });
});
