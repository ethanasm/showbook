import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, renderHook } from '@testing-library/react';
import { useCatchUp } from '@showbook/shared/hooks';

const refetch = mock.fn();
const page = { online: true, savedAt: 1, failed: false, enabled: true, refetch };
const run = () => renderHook((props: typeof page) => useCatchUp(props), { initialProps: page });

describe('useCatchUp', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setInterval'] }));
  afterEach(() => {
    cleanup();
    mock.timers.reset();
    refetch.mock.resetCalls();
  });

  it('asks nothing while the connection holds', () => {
    assert.equal(run().result.current, false);
    mock.timers.tick(60_000);
    assert.equal(refetch.mock.callCount(), 0);
  });

  it('reads again once back online, and every 15 seconds until there is a new copy', () => {
    const hook = run();
    hook.rerender({ ...page, online: false });
    assert.equal(hook.result.current, true);
    assert.equal(refetch.mock.callCount(), 0);
    hook.rerender(page);
    assert.equal(hook.result.current, true);
    assert.equal(refetch.mock.callCount(), 1);
    mock.timers.tick(15_000);
    assert.equal(refetch.mock.callCount(), 2);
    hook.rerender({ ...page, savedAt: 2 });
    assert.equal(hook.result.current, false);
    mock.timers.tick(60_000);
    assert.equal(refetch.mock.callCount(), 2);
  });

  it('keeps trying after a failed read, and not for a show that is gone', () => {
    const hook = run();
    hook.rerender({ ...page, failed: true });
    assert.equal(hook.result.current, true);
    assert.equal(refetch.mock.callCount(), 1);
    hook.rerender({ ...page, failed: true, enabled: false });
    assert.equal(hook.result.current, false);
    mock.timers.tick(60_000);
    assert.equal(refetch.mock.callCount(), 1);
  });
});
