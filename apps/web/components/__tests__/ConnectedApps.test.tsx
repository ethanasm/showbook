import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';

type Row = { id: string; clientName: string; createdAt: Date; lastUsedAt: Date | null };

const state: {
  rows: Row[] | undefined;
  isLoading: boolean;
  isPending: boolean;
  mutated: unknown[];
  invalidated: number;
} = { rows: [], isLoading: false, isPending: false, mutated: [], invalidated: 0 };

let lastOptions: { onSuccess?: () => void; onError?: (e: { message: string }) => void } = {};

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({
        mcpConnections: { list: { invalidate: async () => { state.invalidated += 1; } } },
      }),
      mcpConnections: {
        list: { useQuery: () => ({ data: state.rows, isLoading: state.isLoading }) },
        revoke: {
          useMutation: (opts: typeof lastOptions) => {
            lastOptions = opts;
            return {
              isPending: state.isPending,
              mutate: (input: unknown) => state.mutated.push(input),
            };
          },
        },
      },
    },
  },
});

let Mod: typeof import('../preferences/ConnectedApps');
before(async () => {
  Mod = await import('../preferences/ConnectedApps');
});

beforeEach(() => {
  cleanup();
  state.rows = [];
  state.isLoading = false;
  state.isPending = false;
  state.mutated = [];
  state.invalidated = 0;
});

describe('ConnectedApps', () => {
  it('shows the empty state, and a loading label while fetching', () => {
    const { getByText, rerender } = render(<Mod.ConnectedApps />);
    assert.ok(getByText('None connected'));
    state.rows = undefined;
    state.isLoading = true;
    rerender(<Mod.ConnectedApps />);
    assert.ok(getByText('Checking…'));
  });

  it('lists connections and disconnects one', () => {
    state.rows = [
      { id: 'g1', clientName: 'Claude', createdAt: new Date('2026-12-01T12:00:00Z'), lastUsedAt: new Date('2026-12-08T12:00:00Z') },
      { id: 'g2', clientName: 'Claude Code', createdAt: new Date('2026-12-02T12:00:00Z'), lastUsedAt: null },
    ];
    const { getByLabelText, getByText } = render(<Mod.ConnectedApps />);
    assert.ok(getByText('2 connected'));
    assert.ok(getByText('Claude Code'));
    assert.match(getByText(/not used yet/).textContent ?? '', /connected/);
    assert.match(getByText(/last used/).textContent ?? '', /last used/);
    fireEvent.click(getByLabelText('Disconnect Claude'));
    assert.deepEqual(state.mutated, [{ id: 'g1' }]);

    lastOptions.onSuccess?.();
    assert.equal(state.invalidated, 1);
    // Error path only toasts; it must not throw.
    lastOptions.onError?.({ message: 'Connection not found' });
  });

  it('disables the buttons while a revoke is in flight', () => {
    state.rows = [{ id: 'g1', clientName: 'Claude', createdAt: new Date(), lastUsedAt: null }];
    state.isPending = true;
    const { getByLabelText, getByText } = render(<Mod.ConnectedApps />);
    assert.equal(getByLabelText('Disconnect Claude').hasAttribute('disabled'), true);
    assert.ok(getByText('Claude is connected'));
  });
});
