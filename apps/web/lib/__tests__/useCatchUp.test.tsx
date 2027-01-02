import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useCatchUp, useReadTogether } from '@showbook/shared/hooks';

let works = false;
const refetch = mock.fn(async (_: { cancelRefetch: boolean }) => ({ isSuccess: works, dataUpdatedAt: Date.now() }));
const page = { id: 'a', online: true, savedAt: 1_000, error: null as unknown, refetch };
const run = (over: Partial<typeof page> = {}) =>
  renderHook((props: typeof page) => useCatchUp(props), { initialProps: { ...page, ...over } });
const wait = (ms: number) =>
  act(async () => {
    mock.timers.tick(ms);
  });
const reads = () => refetch.mock.callCount();
const http = (httpStatus: number) => ({ data: { httpStatus } });

describe('useCatchUp', () => {
  beforeEach(() => {
    works = false;
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: 5_000 });
  });
  afterEach(() => {
    cleanup();
    mock.timers.reset();
    refetch.mock.resetCalls();
  });

  it('asks nothing while the connection holds', async () => {
    assert.equal(run().result.current, 'current');
    await wait(60_000);
    assert.equal(reads(), 0);
  });

  it('reads again once back online, and every 15 seconds until that works', async () => {
    const hook = run();
    hook.rerender({ ...page, online: false });
    assert.equal(hook.result.current, 'offline');
    await wait(20_000);
    assert.equal(reads(), 0);
    hook.rerender(page);
    assert.equal(hook.result.current, 'checking');
    await wait(15_000);
    assert.deepEqual(refetch.mock.calls.map((c) => c.arguments[0]), [{ cancelRefetch: true }, { cancelRefetch: false }]);
    works = true;
    await wait(15_000);
    hook.rerender({ ...page, savedAt: Date.now() });
    assert.equal(hook.result.current, 'current');
    await wait(60_000);
    assert.equal(reads(), 3);
  });

  it('a change saved here meanwhile does not count as having read it', async () => {
    const hook = run({ online: false });
    hook.rerender(page);
    await wait(1_000);
    hook.rerender({ ...page, savedAt: Date.now() });
    assert.equal(hook.result.current, 'checking');
    await wait(15_000);
    assert.equal(reads(), 2);
  });

  it('a pane that shows another one first still reads the one it left', async () => {
    works = true;
    const hook = run();
    hook.rerender({ ...page, online: false });
    hook.rerender({ ...page, id: 'b', online: false });
    hook.rerender({ ...page, id: 'b' });
    await wait(1_000);
    hook.rerender({ ...page, id: 'b', savedAt: Date.now() });
    assert.equal(hook.result.current, 'current');
    hook.rerender(page);
    assert.equal(hook.result.current, 'checking');
    await wait(0);
    assert.equal(reads(), 2);
  });

  it('a save that cancels the read does not count as the read', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } } });
    client.setQueryData(['show'], { gate: 'North' }, { updatedAt: 1_000 });
    const answers: ((value: { gate: string; note?: string }) => void)[] = [];
    const hook = renderHook(
      ({ online }) => {
        const query = useQuery({
          queryKey: ['show'],
          queryFn: () => new Promise<{ gate: string; note?: string }>((resolve) => answers.push(resolve)),
        });
        return [useCatchUp({ id: 'a', online, savedAt: query.dataUpdatedAt, error: query.error, refetch: query.refetch }), query.data?.gate];
      },
      {
        initialProps: { online: false },
        wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
      },
    );
    hook.rerender({ online: true });
    await wait(1_000);
    assert.equal(answers.length, 1);
    await act(async () => {
      void client.cancelQueries({ queryKey: ['show'] });
      client.setQueryData(['show'], { gate: 'North', note: 'mine' }, { updatedAt: 1_000 });
    });
    assert.deepEqual(hook.result.current, ['checking', 'North']);
    await wait(15_000);
    assert.equal(answers.length, 2);
    await act(async () => answers[1]!({ gate: 'South' }));
    assert.deepEqual(hook.result.current, ['current', 'South']);
  });

  it('two reads count as one: the older copy, and either failure', async () => {
    const answer = { first: true, second: false };
    const asks: string[] = [];
    const read = (name: 'first' | 'second') => async () => {
      asks.push(name);
      return { isSuccess: answer[name], dataUpdatedAt: Date.now() };
    };
    const first = { dataUpdatedAt: 3_000, error: null as unknown, refetch: read('first') };
    const second = { dataUpdatedAt: 1_000, error: null as unknown, refetch: read('second') };
    const hook = renderHook(
      (p: { online: boolean; first: typeof first; second: typeof second }) => {
        const both = useReadTogether(p.first, p.second);
        return { copy: useCatchUp({ id: 'a', online: p.online, ...both }), savedAt: both.savedAt };
      },
      { initialProps: { online: false, first, second } },
    );
    assert.equal(hook.result.current.savedAt, 1_000);
    hook.rerender({ online: true, first, second });
    await wait(1_000);
    hook.rerender({ online: true, first: { ...first, dataUpdatedAt: 5_000 }, second: { ...second, error: http(500) } });
    assert.deepEqual(hook.result.current, { copy: 'checking', savedAt: 1_000 }, 'half of it is not enough');
    answer.second = true;
    await wait(15_000);
    assert.deepEqual(asks, ['first', 'second', 'first', 'second']);
    hook.rerender({ online: true, first: { ...first, dataUpdatedAt: 21_000 }, second: { ...second, dataUpdatedAt: 21_000 } });
    assert.deepEqual(hook.result.current, { copy: 'current', savedAt: 21_000 });
    // The second one not here yet: nothing is wrong until it fails.
    hook.rerender({ online: true, first: { ...first, dataUpdatedAt: 21_000 }, second: { ...second, dataUpdatedAt: 0 } });
    assert.deepEqual(hook.result.current, { copy: 'current', savedAt: 21_000 });
    hook.rerender({ online: true, first: { ...first, dataUpdatedAt: 21_000 }, second: { ...second, dataUpdatedAt: 0, error: http(500) } });
    assert.equal(hook.result.current.copy, 'checking');
  });

  it('keeps trying after a failure that can pass, and stops at a refusal', async () => {
    const hook = run({ error: http(503) });
    assert.equal(hook.result.current, 'checking');
    await wait(15_000);
    assert.equal(reads(), 2);
    hook.rerender({ ...page, error: http(401) });
    assert.equal(hook.result.current, 'refused');
    await wait(60_000);
    assert.equal(reads(), 2);
  });
});
