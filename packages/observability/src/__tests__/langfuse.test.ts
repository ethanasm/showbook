import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { getLangfuse, flushLangfuse, closeLangfuse, __test, type LangfuseClient } from '../langfuse';
import { getLogger } from '../logger';
import { traceLLM } from '../trace';

const fakeClient = (flush: () => Promise<void> = async () => {}) => ({ flush }) as LangfuseClient;

const ORIG_KEYS = {
  pub: process.env.LANGFUSE_PUBLIC_KEY,
  sec: process.env.LANGFUSE_SECRET_KEY,
};

beforeEach(() => {
  __test.reset();
  delete process.env.LANGFUSE_PUBLIC_KEY;
  delete process.env.LANGFUSE_SECRET_KEY;
});

afterEach(() => {
  __test.reset();
  if (ORIG_KEYS.pub) process.env.LANGFUSE_PUBLIC_KEY = ORIG_KEYS.pub;
  if (ORIG_KEYS.sec) process.env.LANGFUSE_SECRET_KEY = ORIG_KEYS.sec;
});

describe('getLangfuse', () => {
  it('returns null when public key is missing', () => {
    process.env.LANGFUSE_SECRET_KEY = 'sec';
    assert.equal(getLangfuse(), null);
  });

  it('returns null when secret key is missing', () => {
    process.env.LANGFUSE_PUBLIC_KEY = 'pub';
    assert.equal(getLangfuse(), null);
  });

  it('caches null after first miss (does not retry env)', () => {
    assert.equal(getLangfuse(), null);
    process.env.LANGFUSE_PUBLIC_KEY = 'pub';
    process.env.LANGFUSE_SECRET_KEY = 'sec';
    // First call cached _disabled=true, so we still get null without reset.
    assert.equal(getLangfuse(), null);
    __test.reset();
    // Builds the real client: this fails if the SDK drops what we import.
    assert.ok(getLangfuse());
  });

  it('returns the test-injected client', () => {
    const fake = fakeClient();
    __test.set(fake);
    assert.equal(getLangfuse(), fake);
  });
});

describe('flushLangfuse', () => {
  it('resolves when no client is set', async () => {
    await flushLangfuse();
  });

  it('flushes the active client', async () => {
    let flushCalls = 0;
    __test.set(
      fakeClient(async () => {
        flushCalls += 1;
      }),
    );
    await flushLangfuse();
    assert.equal(flushCalls, 1);
  });

  it('swallows errors from the flush', async () => {
    __test.set(
      fakeClient(async () => {
        throw new Error('flush failed');
      }),
    );
    // Must not throw.
    await flushLangfuse();
  });
});

describe('the production client', () => {
  type Request = { url?: string; auth?: string; body: string };

  /** Stands in for Langfuse. `hold` delays every answer until it resolves. */
  async function langfuseServer(status: number, hold?: Promise<void>) {
    const requests: Request[] = [];
    let arrived: () => void = () => {};
    const firstRequest = new Promise<void>((resolve) => (arrived = resolve));
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', async () => {
        requests.push({
          url: req.url,
          auth: req.headers.authorization,
          body: gunzipSync(Buffer.concat(chunks)).toString(),
        });
        arrived();
        await hold;
        res.writeHead(status, { 'content-type': 'application/json' }).end('{}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    process.env.LANGFUSE_PUBLIC_KEY = 'pk';
    process.env.LANGFUSE_SECRET_KEY = 'sk';
    process.env.LANGFUSE_BASEURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    return { requests, firstRequest, stop: () => server.close() };
  }

  const origBaseUrl = process.env.LANGFUSE_BASEURL;
  const logger = getLogger();
  const origWarn = logger.warn;
  afterEach(() => {
    logger.warn = origWarn;
    if (origBaseUrl === undefined) delete process.env.LANGFUSE_BASEURL;
    else process.env.LANGFUSE_BASEURL = origBaseUrl;
  });

  function captureWarnings() {
    const lines: Record<string, unknown>[] = [];
    logger.warn = ((fields: Record<string, unknown>) => void lines.push(fields)) as typeof logger.warn;
    return lines;
  }

  const call = () => traceLLM({ name: 'gen', model: 'm', input: 'secret', run: async () => 'out' });

  it('posts traces to Langfuse with the project keys', async () => {
    const server = await langfuseServer(200);
    try {
      await call();
      await flushLangfuse();
      assert.equal(server.requests.length, 1);
      assert.equal(server.requests[0].url, '/api/public/otel/v1/traces');
      assert.equal(server.requests[0].auth, `Basic ${Buffer.from('pk:sk').toString('base64')}`);
      assert.match(server.requests[0].body, /"gen"/);
    } finally {
      server.stop();
    }
  });

  it('logs a refused flush once, without what was sent', async () => {
    const server = await langfuseServer(410);
    const warnings = captureWarnings();
    try {
      await call();
      await flushLangfuse();
      await call();
      await flushLangfuse();
      assert.equal(server.requests.length, 2);
      assert.equal(warnings.length, 1);
      assert.equal(warnings[0].event, 'langfuse.export_failed');
      assert.equal(warnings[0].status, 410);
      assert.doesNotMatch(JSON.stringify(warnings), /secret/);
    } finally {
      server.stop();
    }
  });

  it('logs a refused send on the batch timer, which has no caller', async () => {
    const server = await langfuseServer(410);
    const warnings = captureWarnings();
    const origInterval = process.env.LANGFUSE_FLUSH_INTERVAL;
    process.env.LANGFUSE_FLUSH_INTERVAL = '0.05';
    try {
      await call();
      const deadline = Date.now() + 3000;
      while (warnings.length === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      assert.equal(warnings[0]?.event, 'langfuse.export_failed');
      assert.equal(warnings[0]?.status, 410);
    } finally {
      if (origInterval === undefined) delete process.env.LANGFUSE_FLUSH_INTERVAL;
      else process.env.LANGFUSE_FLUSH_INTERVAL = origInterval;
      server.stop();
    }
  });

  it('names the network error when Langfuse cannot be reached', async () => {
    process.env.LANGFUSE_PUBLIC_KEY = 'pk';
    process.env.LANGFUSE_SECRET_KEY = 'sk';
    process.env.LANGFUSE_BASEURL = 'http://127.0.0.1:1';
    const warnings = captureWarnings();
    await call();
    await flushLangfuse();
    assert.deepEqual(warnings, [{ event: 'langfuse.export_failed', reason: 'ECONNREFUSED' }]);
  });

  it('waits for a send already under way when closing', async () => {
    let answer: () => void = () => {};
    const server = await langfuseServer(200, new Promise((resolve) => (answer = resolve)));
    try {
      await call();
      const flushing = flushLangfuse();
      await server.firstRequest;
      let closed = false;
      const closing = closeLangfuse().then(() => (closed = true));
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(closed, false);
      answer();
      await Promise.all([flushing, closing]);
    } finally {
      server.stop();
    }
  });
});
