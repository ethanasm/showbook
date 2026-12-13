/**
 * The Langfuse content policy: email-extraction traces keep their model,
 * usage and outcome, and lose their prompt and completion.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isContentMasked, maskContent, maskedErrorLabel } from '../content-policy';
import { withTrace, traceLLM, groqUsage } from '../trace';
import { __test as langfuseTest } from '../langfuse';

interface Recorded {
  name: string;
  model?: string;
  input?: unknown;
  metadata?: Record<string, unknown>;
  output?: unknown;
  usage?: unknown;
  level?: string;
  statusMessage?: string;
}

function makeFakeLangfuse() {
  const generations: Recorded[] = [];
  const traces: Recorded[] = [];
  const generation = (o: {
    name: string;
    model?: string;
    input?: unknown;
    metadata?: Record<string, unknown>;
  }) => {
    const g: Recorded = { name: o.name, model: o.model, input: o.input, metadata: o.metadata };
    generations.push(g);
    return {
      end(e: { output?: unknown; usage?: unknown; level?: string; statusMessage?: string }) {
        Object.assign(g, e);
      },
    };
  };
  const fake = {
    trace(o: { name: string; metadata?: Record<string, unknown> }) {
      const t: Recorded = { name: o.name, metadata: o.metadata };
      traces.push(t);
      return {
        generation,
        update(u: { output?: unknown; metadata?: Record<string, unknown> }) {
          Object.assign(t, u);
        },
      };
    },
    generation,
  };
  return { fake, generations, traces };
}

const EMAIL_BODY = 'Your order for Radiohead at Madison Square Garden, section 104 row 7';
const messages = [
  { role: 'system', content: 'Extract the ticket.' },
  { role: 'user', content: EMAIL_BODY },
];
const completion = {
  choices: [{ message: { content: '{"headliner":"Radiohead","seat":"104-7"}' } }],
  usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
};

function assertNoEmailText(value: unknown): void {
  const text = JSON.stringify(value ?? null);
  assert.ok(!text.includes('Radiohead'), `leaked content: ${text}`);
  assert.ok(!text.includes('Madison'), `leaked content: ${text}`);
}

beforeEach(() => {
  langfuseTest.reset();
});

describe('isContentMasked', () => {
  it('masks every email-extraction generation and trace', () => {
    for (const name of [
      'groq.extractShowFromEmail',
      'groq.extractShowFromPdfText',
      'groq.validateAndDedupTickets',
      'trpc.enrichment.scanGmailForShow',
      'trpc.enrichment.bulkScanGmail',
      'trpc.enrichment.gmailProcessBatch',
      'trpc.enrichment.extractFromPdf',
      'inbound_email.extract',
    ]) {
      assert.equal(isContentMasked(name), true, name);
    }
  });

  it('masks a mail-handling trace nobody listed', () => {
    assert.equal(isContentMasked('groq.summarizeInboxThread'), true);
    assert.equal(isContentMasked('jobs.rescanGmail'), true);
    assert.equal(isContentMasked('groq.classifyE-mail'), true);
  });

  it('leaves the other generations alone', () => {
    for (const name of [
      'groq.parseShowInput',
      'groq.extractCast',
      'groq.extractFestivalLineup',
      'groq.generateDigestPreamble',
      'groq.generateHealthSummaryPreamble',
      'groq.summarizeShowSaved',
      'trpc.enrichment.parseChat',
    ]) {
      assert.equal(isContentMasked(name), false, name);
    }
  });
});

describe('maskContent', () => {
  it('keeps sizes and drops text', () => {
    assert.deepEqual(maskContent('hello'), { masked: true, reason: 'email-content', chars: 5 });
    assert.deepEqual(maskContent(messages), {
      masked: true,
      reason: 'email-content',
      items: 2,
      chars: 'Extract the ticket.'.length + EMAIL_BODY.length,
    });
    assert.deepEqual(maskContent([{ headliner: 'Radiohead' }, null]), {
      masked: true,
      reason: 'email-content',
      items: 2,
    });
    assert.deepEqual(maskContent({ tickets: [{ headliner: 'Radiohead' }] }), {
      masked: true,
      reason: 'email-content',
    });
  });

  it('passes null and undefined through', () => {
    assert.equal(maskContent(null), null);
    assert.equal(maskContent(undefined), undefined);
  });
});

describe('maskedErrorLabel', () => {
  it('keeps the error class and status, never the message', () => {
    const err = Object.assign(new Error(`400 failed_generation: ${EMAIL_BODY}`), { status: 400 });
    err.name = 'BadRequestError';
    assert.equal(maskedErrorLabel(err), 'BadRequestError (status 400)');
    assert.equal(maskedErrorLabel(new TypeError('fetch failed')), 'TypeError');
    assert.equal(maskedErrorLabel('a string'), 'Error');
    assert.equal(maskedErrorLabel(null), 'Error');
  });
});

describe('traceLLM masking', () => {
  it('records model and usage but neither prompt nor completion', async () => {
    const { fake, generations } = makeFakeLangfuse();
    langfuseTest.set(fake);
    const out = await traceLLM({
      name: 'groq.extractShowFromEmail',
      model: 'openai/gpt-oss-120b',
      input: messages,
      metadata: { attempt: 0 },
      run: async () => completion,
      extractUsage: groqUsage,
      extractOutput: (r: typeof completion) => r.choices[0]?.message.content,
    });
    // The caller still gets the real completion.
    assert.equal(out, completion);

    const g = generations[0]!;
    assert.equal(g.model, 'openai/gpt-oss-120b');
    assert.deepEqual(g.usage, { input: 120, output: 30, total: 150 });
    assert.deepEqual(g.metadata, { attempt: 0, contentMasked: true });
    assert.deepEqual(g.output, { masked: true, reason: 'email-content', chars: 40 });
    assertNoEmailText(g.input);
    assertNoEmailText(g.output);
  });

  it('records the failure without the provider message', async () => {
    const { fake, generations } = makeFakeLangfuse();
    langfuseTest.set(fake);
    const err = Object.assign(new Error(`failed_generation: ${EMAIL_BODY}`), { status: 400 });
    await assert.rejects(
      traceLLM({
        name: 'groq.extractShowFromPdfText',
        model: 'm',
        input: messages,
        run: async () => {
          throw err;
        },
      }),
      /failed_generation/,
    );
    assert.equal(generations[0]?.level, 'ERROR');
    assert.equal(generations[0]?.statusMessage, 'Error (status 400)');
  });

  it('leaves an unrelated generation untouched', async () => {
    const { fake, generations } = makeFakeLangfuse();
    langfuseTest.set(fake);
    await assert.rejects(
      traceLLM({
        name: 'groq.parseShowInput',
        model: 'm',
        input: 'Radiohead at MSG',
        run: async () => {
          throw new Error('boom');
        },
      }),
    );
    assert.equal(generations[0]?.input, 'Radiohead at MSG');
    assert.equal(generations[0]?.statusMessage, 'boom');
    assert.equal(generations[0]?.metadata, undefined);
  });
});

describe('withTrace masking', () => {
  it('masks the trace output and every generation under it', async () => {
    const { fake, traces, generations } = makeFakeLangfuse();
    langfuseTest.set(fake);
    await withTrace(
      'inbound_email.extract',
      async () => {
        // A name the policy does not list: masked because of its parent.
        await traceLLM({
          name: 'groq.someFutureHelper',
          model: 'm',
          input: messages,
          run: async () => completion,
          extractUsage: groqUsage,
        });
        return { headliner: 'Radiohead', venue_name: 'Madison Square Garden' };
      },
      { userId: 'u1', metadata: { batchSize: 1 } },
    );

    assert.deepEqual(traces[0]?.metadata, { batchSize: 1, contentMasked: true });
    assert.deepEqual(traces[0]?.output, { masked: true, reason: 'email-content' });
    assertNoEmailText(generations[0]?.input);
    assertNoEmailText(generations[0]?.output);
    assert.deepEqual(generations[0]?.usage, { input: 120, output: 30, total: 150 });
  });

  it('keeps a trace opened inside a masked one masked', async () => {
    const { fake, traces, generations } = makeFakeLangfuse();
    langfuseTest.set(fake);
    await withTrace('inbound_email.extract', async () => {
      // Neither name is on the list: both are masked through the parent.
      return withTrace('helper.lookupVenue', async () => {
        await traceLLM({
          name: 'groq.someFutureHelper',
          model: 'm',
          input: messages,
          run: async () => completion,
          extractUsage: groqUsage,
        });
        return { headliner: 'Radiohead', venue_name: 'Madison Square Garden' };
      });
    });

    assert.equal(traces.length, 2);
    assert.deepEqual(traces[1]?.metadata, { contentMasked: true });
    assert.deepEqual(traces[1]?.output, { masked: true, reason: 'email-content' });
    assertNoEmailText(generations[0]?.input);
    assertNoEmailText(generations[0]?.output);

    // And the mask ends with the masked trace.
    await withTrace('helper.lookupVenue', async () => 'plain');
    assert.equal(traces[2]?.output, 'plain');
  });

  it('masks the error of a failed email trace', async () => {
    const { fake, traces } = makeFakeLangfuse();
    langfuseTest.set(fake);
    await assert.rejects(
      withTrace('trpc.enrichment.bulkScanGmail', async () => {
        throw new Error(`could not parse ${EMAIL_BODY}`);
      }),
    );
    assert.deepEqual(traces[0]?.output, { error: 'Error' });
    assert.deepEqual(traces[0]?.metadata, { contentMasked: true, errored: true });
  });

  it('still records the output of an unrelated trace', async () => {
    const { fake, traces } = makeFakeLangfuse();
    langfuseTest.set(fake);
    await withTrace('trpc.enrichment.parseChat', async () => ({ headliner: 'Radiohead' }));
    assert.deepEqual(traces[0]?.output, { headliner: 'Radiohead' });
    assert.equal(traces[0]?.metadata, undefined);
  });
});
