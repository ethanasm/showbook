/**
 * The Langfuse content policy: email-extraction traces keep their model,
 * usage and outcome, and lose their prompt and completion.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { isContentMasked, maskContent, maskedErrorLabel } from '../content-policy';
import { withTrace, traceLLM, groqUsage } from '../trace';
import { __test as langfuseTest } from '../langfuse';
import { captureLangfuse } from './langfuse-export';

const EMAIL_BODY = 'Your order for Radiohead at Madison Square Garden, section 104 row 7';
const messages = [
  { role: 'system', content: 'Extract the ticket.' },
  { role: 'user', content: EMAIL_BODY },
];
const completion = {
  choices: [{ message: { content: '{"headliner":"Radiohead","seat":"104-7"}' } }],
  usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
};

/** A trace is only sent when it holds an LLM call. */
const callModel = () =>
  traceLLM({ name: 'groq.call', model: 'm', input: 'in', run: async () => 'out' });

function assertNoEmailText(text: string): void {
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
    const langfuse = captureLangfuse();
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

    const g = await langfuse.named('groq.extractShowFromEmail');
    assert.equal(g.model, 'openai/gpt-oss-120b');
    assert.deepEqual(g.usage, { input: 120, output: 30, total: 150 });
    assert.deepEqual(g.metadata, { attempt: 0, contentMasked: true });
    assert.deepEqual(g.output, { masked: true, reason: 'email-content', chars: 40 });
    assertNoEmailText(await langfuse.text());
  });

  it('records the failure without the provider message', async () => {
    const langfuse = captureLangfuse();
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
    const g = await langfuse.named('groq.extractShowFromPdfText');
    assert.equal(g.level, 'ERROR');
    assert.equal(g.statusMessage, 'Error (status 400)');
    assertNoEmailText(await langfuse.text());
  });

  it('leaves an unrelated generation untouched', async () => {
    const langfuse = captureLangfuse();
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
    const g = await langfuse.named('groq.parseShowInput');
    assert.equal(g.input, 'Radiohead at MSG');
    assert.equal(g.statusMessage, 'boom');
    assert.equal(g.metadata, undefined);
  });
});

describe('withTrace masking', () => {
  it('masks the trace output and every generation under it', async () => {
    const langfuse = captureLangfuse();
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

    const trace = await langfuse.named('inbound_email.extract');
    assert.deepEqual(trace.metadata, { batchSize: 1, contentMasked: true });
    assert.deepEqual(trace.output, { masked: true, reason: 'email-content' });
    assertNoEmailText(await langfuse.text());
    const g = await langfuse.named('groq.someFutureHelper');
    assert.deepEqual(g.usage, { input: 120, output: 30, total: 150 });
  });

  it('keeps a trace opened inside a masked one masked', async () => {
    const langfuse = captureLangfuse();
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

    const helper = await langfuse.named('helper.lookupVenue');
    assert.deepEqual(helper.metadata, { contentMasked: true });
    assert.deepEqual(helper.output, { masked: true, reason: 'email-content' });
    assertNoEmailText(await langfuse.text());
  });

  it('stops masking when the masked trace ends', async () => {
    const langfuse = captureLangfuse();
    await withTrace('inbound_email.extract', async () => callModel());
    await withTrace('helper.lookupVenue', async () => {
      await callModel();
      return 'plain';
    });
    assert.equal((await langfuse.named('helper.lookupVenue')).output, 'plain');
  });

  it('masks the error of a failed email trace', async () => {
    const langfuse = captureLangfuse();
    await assert.rejects(
      withTrace('trpc.enrichment.bulkScanGmail', async () => {
        await callModel();
        throw new Error(`could not parse ${EMAIL_BODY}`);
      }),
    );
    const trace = await langfuse.named('trpc.enrichment.bulkScanGmail');
    assert.deepEqual(trace.output, { error: 'Error' });
    assert.deepEqual(trace.metadata, { contentMasked: true, errored: true });
    assertNoEmailText(await langfuse.text());
  });

  it('still records the output of an unrelated trace', async () => {
    const langfuse = captureLangfuse();
    await withTrace('trpc.enrichment.parseChat', async () => {
      await callModel();
      return { headliner: 'Radiohead' };
    });
    const trace = await langfuse.named('trpc.enrichment.parseChat');
    assert.deepEqual(trace.output, { headliner: 'Radiohead' });
    assert.equal(trace.metadata, undefined);
  });
});
