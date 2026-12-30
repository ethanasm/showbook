/**
 * The Gmail import's "Add selected": every ticket is saved as a ticket, and
 * one whose email had no date is only saved with the date the user gives it.
 */
import { afterEach, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { act, cleanup, renderHook } from '@testing-library/react';

const require = createRequire(import.meta.url);
const created: Array<Record<string, unknown>> = [];
const errors: string[] = [];
let refuse = '';

const createShow = {
  mutateAsync: async (input: Record<string, unknown>) => {
    if ((input.headliner as { name: string }).name === refuse) throw new Error('refused');
    created.push(input);
  },
};
mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      useUtils: () => ({ shows: { invalidate: async () => {} } }),
      shows: { create: { useMutation: () => createShow } },
      imports: { setlistfmFetchAttended: { useMutation: () => ({}) } },
    },
  },
});
mock.module('@/lib/sidebar-counts', {
  namedExports: { useInvalidateSidebarCounts: () => async () => {} },
});
mock.module(pathToFileURL(require.resolve('next/navigation')).href, {
  namedExports: { useRouter: () => ({ refresh: () => {} }) },
});
mock.module(pathToFileURL(require.resolve('sonner')).href, {
  namedExports: { toast: { error: (m: string) => errors.push(m) } },
});

let Mod: typeof import('../shows-list/useBulkImportScan');
before(async () => {
  Mod = await import('../shows-list/useBulkImportScan');
});
afterEach(() => {
  cleanup();
  created.length = 0;
  errors.length = 0;
  refuse = '';
});

const ticket = (headliner: string, date: string | null) => ({
  gmailMessageId: `m-${headliner}`,
  headliner,
  production_name: null,
  venue_name: 'The Warfield',
  venue_city: 'San Francisco',
  venue_state: 'CA',
  date,
  seat: null,
  price: null,
  ticket_count: 1,
  kind_hint: 'concert',
  confidence: 'high',
});

async function scanned() {
  const body = `event: done\ndata: ${JSON.stringify({
    tickets: [ticket('Dated', '2027-01-18'), ticket('Undated', null)],
  })}\n\n`;
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response(body));
  const hook = renderHook(() => Mod.useBulkImportScan({ isDuplicate: () => false }));
  await act(async () => hook.result.current.startGmailScan('token'));
  fetchMock.mock.restore();
  return hook;
}

describe('useBulkImportScan', () => {
  it('saves a ticket with no seat or price as a ticket', async () => {
    const { result } = await scanned();
    assert.deepEqual([...result.current.selected], [0]);
    await act(async () => result.current.addSelected());
    assert.equal(created.length, 1);
    assert.equal(created[0]!.date, '2027-01-18');
    assert.equal(created[0]!.hasTickets, true);
    assert.match(String(created[0]!.clientToday), /^\d{4}-\d{2}-\d{2}$/);
  });

  it('adds an undated ticket only once it has a date', async () => {
    const { result } = await scanned();
    act(() => result.current.toggleSelected(1));
    assert.equal(result.current.addableCount, 1);
    act(() => result.current.setTypedDate(1, '2027-05-06'));
    assert.equal(result.current.addableCount, 2);
    await act(async () => result.current.addSelected());
    assert.deepEqual(created.map((c) => c.date), ['2027-01-18', '2027-05-06']);
  });

  it('names what it could not add', async () => {
    refuse = 'Dated';
    const { result } = await scanned();
    await act(async () => result.current.addSelected());
    assert.deepEqual(created, []);
    assert.match(errors[0]!, /Dated/);
  });
});
