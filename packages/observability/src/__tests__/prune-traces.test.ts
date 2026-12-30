import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { deleteOldTraces } from '../prune-traces';

const KEYS = ['LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASEURL'] as const;
const saved = KEYS.map((k) => process.env[k]);
const NOW = new Date('2027-02-01T07:00:00Z');

/** What Langfuse returns for each page of old records; the last one has no cursor. */
let pages: string[][];
let endless: boolean;
let deleteStatus: number;
let reads: URL[];
let deleted: string[][];
let auth: Set<string | undefined>;
let server: Server;

beforeEach(async () => {
  pages = [];
  endless = false;
  deleteStatus = 200;
  reads = [];
  deleted = [];
  auth = new Set();
  server = createServer(async (req, res) => {
    auth.add(req.headers.authorization);
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url!, 'http://langfuse');
    if (req.method === 'DELETE' && url.pathname === '/api/public/traces') {
      deleted.push(JSON.parse(body).traceIds);
      return res.writeHead(deleteStatus).end('{"message":"quotes a record"}');
    }
    assert.equal(url.pathname, '/api/public/v2/observations');
    reads.push(url);
    const page = Number(url.searchParams.get('cursor') ?? 0);
    const more = endless || page + 1 < pages.length;
    res.end(
      JSON.stringify({
        data: (pages[page] ?? []).map((traceId) => ({ traceId })),
        meta: more ? { cursor: String(page + 1) } : {},
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.LANGFUSE_PUBLIC_KEY = 'pk';
  process.env.LANGFUSE_SECRET_KEY = 'sk';
  process.env.LANGFUSE_BASEURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  KEYS.forEach((k, i) => {
    if (saved[i] === undefined) delete process.env[k];
    else process.env[k] = saved[i];
  });
});

describe('deleteOldTraces', () => {
  it('deletes each trace older than 21 days once, past an empty page', async () => {
    pages = [['a', 'a', 'b'], [], ['b', 'c']];
    assert.equal(await deleteOldTraces(NOW), 3);
    assert.deepEqual(deleted, [['a', 'b', 'c']]);
    assert.equal(reads.length, 3);
    for (const url of reads) {
      assert.equal(url.searchParams.get('toStartTime'), '2027-01-11T07:00:00.000Z');
      assert.equal(url.searchParams.get('fromStartTime'), '2026-12-30T08:00:00.000Z');
    }
    assert.deepEqual([...auth], [`Basic ${Buffer.from('pk:sk').toString('base64')}`]);
  });

  it('deletes at most 1,000 traces a request', async () => {
    pages = [Array.from({ length: 1001 }, (_, i) => `t${i}`)];
    assert.equal(await deleteOldTraces(NOW), 1001);
    assert.deepEqual(deleted.map((ids) => ids.length), [1000, 1]);
  });

  it('deletes nothing when nothing is old', async () => {
    pages = [[]];
    assert.equal(await deleteOldTraces(NOW), 0);
    assert.deepEqual(deleted, []);
  });

  it('throws when Langfuse refuses, without quoting its answer', async () => {
    pages = [['a']];
    deleteStatus = 429;
    await assert.rejects(deleteOldTraces(NOW), { message: 'Langfuse answered 429 to DELETE traces' });
  });

  it('deletes what it found and then fails when there is too much to read', async () => {
    pages = [['a']];
    endless = true;
    await assert.rejects(deleteOldTraces(NOW), /more than 25 pages/);
    assert.deepEqual(deleted, [['a']]);
  });

  it('leaves the records from before the limit existed alone', async () => {
    pages = [['old']];
    assert.equal(await deleteOldTraces(new Date('2027-01-20T07:00:00Z')), 0);
    assert.equal(reads.length, 0);
  });

  it('does nothing without Langfuse keys', async () => {
    delete process.env.LANGFUSE_SECRET_KEY;
    assert.equal(await deleteOldTraces(NOW), null);
    assert.equal(reads.length, 0);
  });
});
