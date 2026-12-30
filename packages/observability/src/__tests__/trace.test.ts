/**
 * Unit tests for trace.ts. Without keys (LANGFUSE_PUBLIC_KEY is unset in
 * tests) both helpers just run the supplied function. The rest runs the real
 * Langfuse SDK with an in-memory exporter, so an upgrade that changes what is
 * sent fails here: a fake client kept passing for weeks after Langfuse stopped
 * accepting what the old SDK sent.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { withTrace, traceLLM, groqUsage } from '../trace';
import { __test as langfuseTest, type LangfuseClient } from '../langfuse';
import { captureLangfuse } from './langfuse-export';

beforeEach(() => {
  langfuseTest.reset();
});

describe('withTrace (no client)', () => {
  it('runs the function unchanged when Langfuse is not configured', async () => {
    const result = await withTrace('foo', async () => 42);
    assert.equal(result, 42);
  });

  it('propagates errors when no client', async () => {
    await assert.rejects(
      withTrace('foo', async () => {
        throw new Error('bang');
      }),
      /bang/,
    );
  });
});

const callModel = () =>
  traceLLM({ name: 'child', model: 'm', input: 'i', run: async () => 'o' });

describe('withTrace (with Langfuse)', () => {
  it('sends the trace, its output and who it was for', async () => {
    const langfuse = captureLangfuse();
    const before = Date.now();
    const result = await withTrace(
      'the-trace',
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        await callModel();
        return 'ok';
      },
      { userId: 'u1', sessionId: 's1', tags: ['job'], metadata: { jobId: 'j1' } },
    );
    assert.equal(result, 'ok');

    const trace = await langfuse.named('the-trace');
    assert.equal(trace.output, 'ok');
    assert.deepEqual(trace.metadata, { jobId: 'j1' });
    const child = await langfuse.named('child');
    assert.equal(child.traceId, trace.traceId);
    assert.equal(child.parentId, trace.id);
    for (const sent of [trace, child]) {
      assert.equal(sent.userId, 'u1');
      assert.equal(sent.sessionId, 's1');
      assert.deepEqual(sent.tags, ['job']);
    }
    // Timed from when the work began, not from its first LLM call.
    assert.ok(trace.startTime >= before - 1 && trace.startTime < child.startTime - 10);
  });

  it('sends nothing when there was no LLM call', async () => {
    const langfuse = captureLangfuse();
    await withTrace('a-job', async () => 'done');
    await assert.rejects(
      withTrace('failing-job', async () => {
        throw new Error('die');
      }),
    );
    assert.deepEqual(await langfuse.sent(), []);
  });

  it('nests a trace opened inside another', async () => {
    const langfuse = captureLangfuse();
    await withTrace('outer', () => withTrace('inner', callModel), { userId: 'u1' });
    const [outer, inner, child] = await Promise.all(['outer', 'inner', 'child'].map(langfuse.named));
    assert.equal(inner?.parentId, outer?.id);
    assert.equal(child?.parentId, inner?.id);
    assert.equal(child?.userId, 'u1');
  });

  it('keeps concurrent traces apart', async () => {
    const langfuse = captureLangfuse();
    await Promise.all(
      ['a', 'b'].map((id) =>
        withTrace(
          `trace-${id}`,
          () => traceLLM({ name: `call-${id}`, model: 'm', input: id, run: async () => id }),
          { userId: id },
        ),
      ),
    );
    for (const id of ['a', 'b']) {
      const call = await langfuse.named(`call-${id}`);
      assert.equal(call.parentId, (await langfuse.named(`trace-${id}`)).id);
      assert.equal(call.userId, id);
    }
  });

  it('sends the parent of an LLM call that starts after the trace has failed', async () => {
    const langfuse = captureLangfuse();
    let go: () => void = () => {};
    const waiting = new Promise<void>((resolve) => (go = resolve));
    let late: Promise<unknown> = Promise.resolve();
    await assert.rejects(
      withTrace('root', async () => {
        late = waiting.then(callModel);
        await Promise.all([late, Promise.reject(new Error('fetch failed'))]);
      }),
    );
    go();
    await late;
    const root = await langfuse.named('root');
    assert.equal((await langfuse.named('child')).parentId, root.id);
  });

  it('records error on failure but rethrows', async () => {
    const langfuse = captureLangfuse();
    await assert.rejects(
      withTrace('failing', async () => {
        await callModel();
        throw new Error('die');
      }),
      /die/,
    );
    const trace = await langfuse.named('failing');
    assert.deepEqual(trace.output, { error: 'die' });
    assert.equal(trace.level, 'ERROR');
  });

  it('runs the work when Langfuse throws', async () => {
    langfuseTest.set({
      startObservation: () => {
        throw new Error('langfuse is broken');
      },
      flush: async () => {},
    } as unknown as LangfuseClient);
    assert.equal(await withTrace('t', callModel), 'o');
  });
});

describe('traceLLM (no client)', () => {
  it('runs and returns the result unchanged', async () => {
    const result = await traceLLM({
      name: 'gen',
      model: 'm1',
      input: 'in',
      run: async () => ({ choices: [{ message: { content: 'x' } }] }),
    });
    assert.deepEqual(result, { choices: [{ message: { content: 'x' } }] });
  });

  it('propagates errors when no client', async () => {
    await assert.rejects(
      traceLLM({
        name: 'gen',
        model: 'm1',
        input: 'in',
        run: async () => {
          throw new Error('llm-fail');
        },
      }),
      /llm-fail/,
    );
  });
});

describe('traceLLM (with Langfuse)', () => {
  it('sends a top-level generation with its tokens when there is no parent trace', async () => {
    const langfuse = captureLangfuse();
    await traceLLM({
      name: 'top',
      model: 'm',
      input: 'i',
      modelParameters: { temperature: 0 },
      run: async () => ({ usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } }),
      extractUsage: groqUsage,
    });
    const g = await langfuse.named('top');
    assert.equal(g.type, 'generation');
    assert.equal(g.model, 'm');
    assert.equal(g.input, 'i');
    assert.deepEqual(g.modelParameters, { temperature: 0 });
    assert.deepEqual(g.usage, { input: 1, output: 2, total: 3 });
    assert.equal(g.parentId, undefined);
  });

  it('records ERROR level on failure', async () => {
    const langfuse = captureLangfuse();
    await assert.rejects(
      traceLLM({
        name: 'bad',
        model: 'm',
        input: 'i',
        run: async () => {
          throw new Error('explode');
        },
      }),
      /explode/,
    );
    const g = await langfuse.named('bad');
    assert.equal(g.level, 'ERROR');
    assert.equal(g.statusMessage, 'explode');
  });

  it('uses extractOutput when provided', async () => {
    const langfuse = captureLangfuse();
    await traceLLM({
      name: 'e',
      model: 'm',
      input: 'i',
      run: async () => ({ payload: 'X', _meta: 'hide' }),
      extractOutput: (o: { payload: string }) => o.payload,
    });
    assert.equal((await langfuse.named('e')).output, 'X');
  });
});

describe('groqUsage', () => {
  it('returns undefined when no usage', () => {
    assert.equal(groqUsage({} as never), undefined);
  });

  it('maps groq snake_case to camelCase', () => {
    const u = groqUsage({
      usage: { prompt_tokens: 5, completion_tokens: 10, total_tokens: 15 },
    });
    assert.deepEqual(u, { promptTokens: 5, completionTokens: 10, totalTokens: 15 });
  });

  it('handles missing fields', () => {
    const u = groqUsage({ usage: { total_tokens: 7 } });
    assert.deepEqual(u, {
      promptTokens: undefined,
      completionTokens: undefined,
      totalTokens: 7,
    });
  });
});
