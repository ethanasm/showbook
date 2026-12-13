/**
 * The forwarded-mail extractor (`inbound-email/extract.ts`): the same Groq
 * call as the Gmail scan's `extractShowFromEmail`, except that a failed call
 * throws instead of reading as "no ticket", and the pipeline's sorting of
 * those failures. A fake client stands in for Groq through each module's
 * `__test` seam.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { extractShowFromEmail, __test as groqTest } from '../groq';
import {
  LlmCallError,
  LlmEmptyResponseError,
  LlmParseError,
  LlmValidationError,
} from '../llm-call';
import {
  InboundRetryError,
  classifyLlmFailure,
  extractTicketFromEmail,
  __test as extractTest,
} from '../inbound-email/extract';

const TICKET = {
  headliner: 'Radiohead',
  production_name: null,
  venue_name: 'Example Arena',
  venue_city: 'New York',
  venue_state: 'NY',
  date: '2025-08-16',
  seat: null,
  price: null,
  ticket_count: 2,
  kind_hint: 'concert',
  confidence: 'high',
};

function fakeClient(impl: (request: unknown) => Promise<unknown>) {
  const requests: unknown[] = [];
  const client = {
    chat: {
      completions: {
        create: async (request: unknown) => {
          requests.push(request);
          return impl(request);
        },
      },
    },
  };
  return { client, requests };
}

const answer = (content: string | null) => ({ choices: [{ message: { content } }] });
const ARGS = ['Your order', 'Two tickets for the show', 'orders@tickets.test', '2025-03-04'] as const;

beforeEach(() => {
  groqTest.setClient(null);
  extractTest.setClient(null);
  process.env.GROQ_API_KEY = 'test-key';
});

describe('extractTicketFromEmail', () => {
  it('sends exactly the request the Gmail scan sends', async () => {
    const scan = fakeClient(async () => answer(JSON.stringify(TICKET)));
    const inbound = fakeClient(async () => answer(JSON.stringify(TICKET)));
    groqTest.setClient(scan.client);
    extractTest.setClient(inbound.client);

    const fromScan = await extractShowFromEmail(...ARGS);
    const fromInbound = await extractTicketFromEmail(...ARGS);

    // Model, prompt, message layout and parameters: a change to one side
    // without the other fails here.
    assert.deepEqual(inbound.requests, scan.requests);
    assert.deepEqual(fromInbound, fromScan);
    assert.deepEqual(fromInbound, TICKET);
  });

  it('truncates a long body the way the scan does', async () => {
    const scan = fakeClient(async () => answer(JSON.stringify(TICKET)));
    const inbound = fakeClient(async () => answer(JSON.stringify(TICKET)));
    groqTest.setClient(scan.client);
    extractTest.setClient(inbound.client);
    const long = 'x'.repeat(20_000);
    await extractShowFromEmail('s', long, 'f');
    await extractTicketFromEmail('s', long, 'f');
    assert.deepEqual(inbound.requests, scan.requests);
  });

  it('accepts and rejects the same answers as the scan’s schema', async () => {
    const bad = { ...TICKET, confidence: 'certain' };
    groqTest.setClient(fakeClient(async () => answer(JSON.stringify(bad))).client);
    extractTest.setClient(fakeClient(async () => answer(JSON.stringify(bad))).client);
    assert.equal(await extractShowFromEmail(...ARGS), null);
    await assert.rejects(extractTicketFromEmail(...ARGS), LlmValidationError);
  });

  it('returns a low-confidence answer for the caller to judge', async () => {
    const unsure = { ...TICKET, confidence: 'low' };
    extractTest.setClient(fakeClient(async () => answer(JSON.stringify(unsure))).client);
    assert.deepEqual(await extractTicketFromEmail(...ARGS), unsure);
  });

  it('throws where the scan’s extractor returns null', async () => {
    const down = Object.assign(new Error('upstream'), { status: 503 });
    groqTest.setClient(
      fakeClient(async () => {
        throw down;
      }).client,
    );
    extractTest.setClient(
      fakeClient(async () => {
        throw down;
      }).client,
    );
    // The behaviour the forwarding path cannot use: an outage reads as "no ticket".
    assert.equal(await extractShowFromEmail(...ARGS, 0), null);
    await assert.rejects(extractTicketFromEmail(...ARGS), (err) => {
      assert.ok(err instanceof LlmCallError);
      assert.equal(classifyLlmFailure(err), 'retry');
      return true;
    });
  });

  it('throws on an empty or non-JSON answer', async () => {
    extractTest.setClient(fakeClient(async () => answer(null)).client);
    await assert.rejects(extractTicketFromEmail(...ARGS), LlmEmptyResponseError);
    extractTest.setClient(fakeClient(async () => answer('not json')).client);
    await assert.rejects(extractTicketFromEmail(...ARGS), LlmParseError);
  });

  it('asks for a retry when the server has no Groq key', async () => {
    delete process.env.GROQ_API_KEY;
    await assert.rejects(extractTicketFromEmail(...ARGS), (err) => {
      assert.equal(classifyLlmFailure(err), 'retry');
      return true;
    });
  });
});

describe('classifyLlmFailure', () => {
  const call = (status?: number) =>
    new LlmCallError('Groq call failed', status === undefined ? new TypeError('fetch failed') : { status });

  it('treats a daily limit as a limit, bare or wrapped by the budget gate', () => {
    const limit = new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Daily AI budget exhausted' });
    assert.equal(classifyLlmFailure(limit), 'limit');
    assert.equal(classifyLlmFailure(new LlmCallError('LLM daily budget exhausted', limit)), 'limit');
  });

  it('asks for a retry when the provider is down, throttling or unreachable', () => {
    for (const status of [429, 408, 500, 502, 503, 529]) {
      assert.equal(classifyLlmFailure(call(status)), 'retry', String(status));
    }
    assert.equal(classifyLlmFailure(call()), 'retry');
    assert.equal(classifyLlmFailure(new LlmCallError('no cause')), 'retry');
  });

  it('does not retry a request the provider refuses', () => {
    for (const status of [400, 401, 403, 404, 413, 422]) {
      assert.equal(classifyLlmFailure(call(status)), 'fatal', String(status));
    }
  });

  it('reads an unusable answer as no ticket', () => {
    assert.equal(classifyLlmFailure(new LlmEmptyResponseError('empty')), 'unreadable');
    assert.equal(classifyLlmFailure(new LlmParseError('bad json')), 'unreadable');
    assert.equal(classifyLlmFailure(new LlmValidationError('bad shape')), 'unreadable');
  });

  it('treats anything else as a bug, not something to retry', () => {
    assert.equal(classifyLlmFailure(new Error('boom')), 'fatal');
    assert.equal(classifyLlmFailure(new TRPCError({ code: 'BAD_REQUEST' })), 'fatal');
    assert.equal(classifyLlmFailure(null), 'fatal');
    assert.equal(classifyLlmFailure('text'), 'fatal');
  });

  it('names its retry error', () => {
    const err = new InboundRetryError('LLM provider unavailable');
    assert.equal(err.name, 'InboundRetryError');
    assert.ok(err instanceof Error);
  });
});
