import { before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { cleanup, renderHook } from '@testing-library/react';

const require = createRequire(import.meta.url);

type Vars = { showId: string; newState: 'past' | 'ticketed' };
type Options = {
  onSuccess: (result: unknown, vars: Vars) => void;
  onSettled: (result: unknown, error: unknown, vars: Vars) => void;
};
type Toast = { text: string; opts?: { duration?: number; action?: { label: string; onClick: () => void } } };

let options: Options;
const sent: Vars[] = [];
const toasts: Toast[] = [];
let invalidated = 0;
const invalidate = async () => { invalidated += 1; };

// By resolved path: the code under test loads sonner's CommonJS build.
mock.module(pathToFileURL(require.resolve('sonner')).href, {
  namedExports: { toast: { success: (text: string, opts?: Toast['opts']) => toasts.push({ text, opts }) } },
});
mock.module('@/lib/sidebar-counts', {
  namedExports: { useInvalidateSidebarCounts: () => invalidate },
});
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({ shows: { invalidate }, performers: { invalidate }, venues: { invalidate } }),
      shows: {
        updateState: {
          useMutation: (opts: Options) => {
            options = opts;
            return { mutate: (vars: Vars) => sent.push(vars) };
          },
        },
      },
    },
  },
});

const succeed = (vars: Vars) => {
  options.onSuccess({}, vars);
  options.onSettled({}, null, vars);
};

let useMarkWent: typeof import('../useMarkWent').useMarkWent;
before(async () => {
  ({ useMarkWent } = await import('../useMarkWent'));
});
beforeEach(() => {
  cleanup();
  sent.length = 0;
  toasts.length = 0;
  invalidated = 0;
});

describe('useMarkWent', () => {
  it('offers Undo for ten seconds, and Undo gives the tickets back', () => {
    const { result, unmount } = renderHook(() => useMarkWent());
    result.current.markWent('a');
    assert.equal(toasts.length, 0, 'nothing is claimed before the server answers');
    // The row is usually gone from its list by the time the answer comes.
    unmount();
    succeed(sent[0]!);
    assert.equal(toasts[0]!.text, 'Marked as Attended');
    assert.equal(toasts[0]!.opts?.duration, 10_000);
    assert.equal(invalidated, 4);

    toasts[0]!.opts!.action!.onClick();
    assert.deepEqual(sent[1], { showId: 'a', newState: 'ticketed' });
    succeed(sent[1]!);
    assert.equal(toasts[1]!.text, 'Back to Have tickets');
    assert.equal(toasts[1]!.opts, undefined);
  });

  it('gives each of two shows marked in a row its own Undo', () => {
    const { result } = renderHook(() => useMarkWent());
    result.current.markWent('a');
    result.current.markWent('b');
    succeed(sent[0]!);
    succeed(sent[1]!);
    toasts[0]!.opts!.action!.onClick();
    assert.deepEqual(sent[2], { showId: 'a', newState: 'ticketed' });
    assert.equal(toasts.length, 2);
  });

  it('sends a double click once, and can be tried again after a refusal', () => {
    const { result } = renderHook(() => useMarkWent());
    result.current.markWent('a');
    result.current.markWent('a');
    assert.equal(sent.length, 1);
    options.onSettled(undefined, new Error('refused'), sent[0]!);
    assert.equal(toasts.length, 0, 'the shared handler reports the error');
    result.current.markWent('a');
    assert.equal(sent.length, 2);
  });
});
