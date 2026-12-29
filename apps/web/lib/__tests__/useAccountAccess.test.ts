import { before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, renderHook } from '@testing-library/react';

const state: { data: unknown; options: unknown } = { data: undefined, options: undefined };

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      account: {
        access: {
          useQuery: (_input: unknown, options: unknown) => {
            state.options = options;
            return { data: state.data };
          },
        },
      },
    },
  },
});

let useAccountAccess: typeof import('../useAccountAccess').useAccountAccess;
before(async () => {
  ({ useAccountAccess } = await import('../useAccountAccess'));
});
beforeEach(() => {
  cleanup();
  state.data = undefined;
});

describe('useAccountAccess', () => {
  it('reads both switches as off while the query is loading', () => {
    const { result } = renderHook(() => useAccountAccess());
    assert.deepEqual(result.current, { gmail: false, spotify: false, appleMusic: false, loaded: false });
  });

  it('returns the switches once the query answers', () => {
    state.data = { gmail: true, spotify: false };
    const { result } = renderHook(() => useAccountAccess());
    assert.deepEqual(result.current, { gmail: true, spotify: false, appleMusic: false, loaded: true });
  });
});
