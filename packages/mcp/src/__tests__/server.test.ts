import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { RATE_LIMITS, SERVER_INSTRUCTIONS, TOOLS, createShowbookMcpServer, runTool } from '../server';
import { defineTool, type ToolContext } from '../tool';
import { IDS, NOW } from './_helpers';

let n = 0;
function ctx(caller: unknown = {}): ToolContext {
  // Fresh user per test: the rate-limit buckets are process-wide.
  n += 1;
  return { caller: caller as never, userId: `server-test-${n}`, now: () => NOW };
}

const okTool = defineTool({
  name: 'ok',
  title: 'ok',
  description: 'ok',
  input: z.object({}),
  write: false,
  run: async () => ({ hello: 'world' }),
});

const writeTool = defineTool({ ...okTool, name: 'w', write: true });

function throwing(err: unknown) {
  return defineTool({
    ...okTool,
    run: async () => {
      throw err;
    },
  });
}

function text(res: { content: unknown[] }): string {
  return (res.content[0] as { text: string }).text;
}

describe('runTool', () => {
  it('returns the tool result as JSON text', async () => {
    const res = await runTool(okTool, {}, ctx());
    assert.equal(res.isError, undefined);
    assert.deepEqual(JSON.parse(text(res)), { hello: 'world' });
  });

  it('maps expected tRPC errors to a readable isError result', async () => {
    const res = await runTool(
      throwing(new TRPCError({ code: 'NOT_FOUND', message: 'Show not found' })),
      {},
      ctx(),
    );
    assert.equal(res.isError, true);
    assert.equal(text(res), 'NOT_FOUND: Show not found');
  });

  it('hides unexpected errors behind a generic message', async () => {
    const res = await runTool(throwing(new Error('connection reset: db at 10.0.0.5')), {}, ctx());
    assert.equal(res.isError, true);
    assert.doesNotMatch(text(res), /10\.0\.0\.5/);
    const internal = await runTool(
      throwing(new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'secret detail' })),
      {},
      ctx(),
    );
    assert.doesNotMatch(text(internal), /secret detail/);
  });

  it('enforces the per-user bucket across all tools', async () => {
    const c = ctx();
    for (let i = 0; i < RATE_LIMITS.all.max; i += 1) {
      assert.equal((await runTool(okTool, {}, c)).isError, undefined);
    }
    const limited = await runTool(okTool, {}, c);
    assert.equal(limited.isError, true);
    assert.match(text(limited), /Rate limit/);
  });

  it('enforces the tighter bucket on write tools only', async () => {
    const c = ctx();
    for (let i = 0; i < RATE_LIMITS.write.max; i += 1) {
      assert.equal((await runTool(writeTool, {}, c)).isError, undefined);
    }
    assert.equal((await runTool(writeTool, {}, c)).isError, true);
    assert.equal((await runTool(okTool, {}, c)).isError, undefined);
  });
});

async function connect(caller: unknown) {
  const server = createShowbookMcpServer(ctx(caller));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  return client;
}

describe('createShowbookMcpServer', () => {
  it('advertises every tool with hints that match read vs write', async () => {
    const client = await connect({});
    assert.equal(client.getInstructions(), SERVER_INSTRUCTIONS);
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      TOOLS.map((t) => t.name).sort(),
    );
    const byName = new Map(tools.map((t) => [t.name, t]));
    assert.equal(byName.get('list_shows')!.annotations!.readOnlyHint, true);
    assert.equal(byName.get('add_show')!.annotations!.readOnlyHint, false);
    assert.equal(byName.get('add_show')!.annotations!.destructiveHint, false);
    assert.equal(byName.get('unfollow_venue')!.annotations!.destructiveHint, true);
    assert.equal(byName.get('find_events')!.annotations!.openWorldHint, true);
    assert.ok((byName.get('list_shows')!.inputSchema.properties as Record<string, unknown>).text);
  });

  it('validates arguments and runs the tool against the caller', async () => {
    const client = await connect({
      performers: {
        detail: async () => ({ id: IDS.phoebe, name: 'Phoebe Bridgers', isFollowed: false, showCount: 0, firstSeen: null, lastSeen: null }),
        userShows: async () => [],
      },
    });
    const ok = await client.callTool({ name: 'get_artist', arguments: { artistId: IDS.phoebe } });
    assert.equal(ok.isError, undefined);
    assert.equal(JSON.parse(text(ok as never)).artist.name, 'Phoebe Bridgers');

    const bad = await client.callTool({ name: 'get_artist', arguments: { artistId: 'not-a-uuid' } });
    assert.equal(bad.isError, true);
  });
});
