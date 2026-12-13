/**
 * Component tests for the festival lineup modal and its picker on the
 * Add page: the reading / error / picking states, row selection, role
 * toggles, filtering, bulk actions, inline name edits and submit.
 * The flow hook is replaced by a plain object so each test can drive
 * the phase directly.
 */

import { describe, it, beforeEach, before, mock } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FestivalLineupFlow } from '../add/useFestivalLineup';
import type { FestivalLineupRow } from '../add/useFestivalLineup';

const search = {
  local: [] as Array<{ id: string; name: string; imageUrl: string | null; ticketmasterAttractionId: string | null; musicbrainzId: string | null }>,
  tm: [] as Array<{ tmAttractionId: string; name: string; imageUrl: string | null; musicbrainzId: string | null }>,
};

mock.module('@/lib/trpc', {
  namedExports: {
    trpc: {
      performers: {
        search: { useQuery: () => ({ data: search.local, isFetching: false }) },
        searchExternal: { useQuery: () => ({ data: search.tm, isFetching: false }) },
      },
    },
  },
});

let Modal: typeof import('../add/FestivalLineupModal').FestivalLineupModal;
before(async () => {
  Modal = (await import('../add/FestivalLineupModal')).FestivalLineupModal;
});

beforeEach(() => {
  cleanup();
  search.local = [];
  search.tm = [];
});

const ROWS: FestivalLineupRow[] = [
  { id: 'a', name: 'Radiohead', tier: 'headliner', tmMatch: null },
  {
    id: 'b',
    name: 'Phoebe Bridgers',
    tier: 'support',
    tmMatch: { tmAttractionId: 'K1', name: 'Phoebe Bridgers', imageUrl: 'https://x/p.jpg', musicbrainzId: null },
  },
];

type Calls = Record<string, unknown[][]>;

function makeFlow(overrides: Partial<FestivalLineupFlow> = {}) {
  const calls: Calls = {};
  const rec = (name: string) => (...args: unknown[]) => {
    (calls[name] ??= []).push(args);
  };
  const flow = {
    phase: 'picking',
    error: null,
    meta: { festivalName: 'Governors Ball', startDate: '2027-06-06', endDate: '2027-06-08', venueHint: 'Flushing Meadows' },
    rows: ROWS,
    selected: new Set(['a']),
    counts: { headliners: 1, support: 0, unselected: 1 },
    isMatching: false,
    extractFromFile: rec('extractFromFile'),
    toggle: rec('toggle'),
    setTier: rec('setTier'),
    setRowName: rec('setRowName'),
    reorder: rec('reorder'),
    tierFor: (r: FestivalLineupRow) => r.tier,
    toggleAll: rec('toggleAll'),
    selectAll: rec('selectAll'),
    deselectAll: rec('deselectAll'),
    submit: rec('submit'),
    reset: rec('reset'),
    ...overrides,
  } as unknown as FestivalLineupFlow;
  return { flow, calls };
}

describe('FestivalLineupModal', () => {
  it('renders nothing when closed', () => {
    const { flow } = makeFlow();
    const { container } = render(<Modal open={false} onClose={() => {}} flow={flow} submitLabel="Add to show" />);
    assert.equal(container.innerHTML, '');
  });

  it('shows a reading state while extracting', () => {
    const { flow } = makeFlow({ phase: 'extracting', meta: null } as Partial<FestivalLineupFlow>);
    const { getByRole, getByText } = render(<Modal open onClose={() => {}} flow={flow} submitLabel="Add" />);
    assert.ok(getByText('Reading poster…'));
    assert.match(getByRole('status').textContent ?? '', /Reading the poster/);
  });

  it('shows the error and resets on Close & try again', () => {
    const { flow, calls } = makeFlow({ phase: 'error', error: 'Bad poster', meta: null } as Partial<FestivalLineupFlow>);
    let closed = 0;
    const { getByRole, getByText } = render(<Modal open onClose={() => { closed += 1; }} flow={flow} submitLabel="Add" />);
    assert.ok(getByText('Festival lineup'));
    assert.equal(getByRole('alert').textContent, 'Bad poster');
    fireEvent.click(getByRole('button', { name: 'Close & try again' }));
    assert.equal(calls.reset?.length, 1);
    assert.equal(closed, 1);
  });

  it('shows the daily-limit notice instead of the extraction error', () => {
    const { flow } = makeFlow({
      phase: 'error',
      error: 'Daily limit reached for AI-assisted features. It resets at midnight UTC.',
      dailyLimit: { limit: 'ai', resetsAt: '2026-12-13T00:00:00.000Z' },
      meta: null,
    } as Partial<FestivalLineupFlow>);
    const { getByTestId, queryByRole, getByRole } = render(
      <Modal open onClose={() => {}} flow={flow} submitLabel="Add" />,
    );
    assert.match(getByTestId('daily-limit-notice').textContent ?? '', /AI-assisted features are paused until/);
    assert.equal(queryByRole('alert'), null);
    assert.ok(getByRole('button', { name: 'Close & try again' }));
  });

  it('shows the festival name, dates and venue above the picker', () => {
    const { flow } = makeFlow();
    const { getByText, getByTestId, getAllByTestId } = render(
      <Modal open onClose={() => {}} flow={flow} submitLabel="Add to show" />,
    );
    assert.ok(getByText('Governors Ball'));
    assert.equal(getByTestId('festival-lineup-dates').textContent, '2027-06-06 – 2027-06-08 · Flushing Meadows');
    assert.equal(getAllByTestId('festival-lineup-row').length, 2);
  });
});

describe('FestivalLineupPicker', () => {
  function renderPicker(overrides: Partial<FestivalLineupFlow> = {}) {
    const made = makeFlow(overrides);
    const utils = render(<Modal open onClose={() => {}} flow={made.flow} submitLabel="Add to show" />);
    return { ...utils, ...made };
  }

  it('toggles a row from its checkbox and from the row itself', () => {
    const { getByRole, getAllByTestId, calls } = renderPicker();
    const box = getByRole('checkbox', { name: 'Select Radiohead' });
    assert.equal(box.getAttribute('aria-checked'), 'true');
    fireEvent.click(box);
    fireEvent.click(getAllByTestId('festival-lineup-row')[1]!);
    assert.deepEqual(calls.toggle, [['a'], ['b']]);
  });

  it('sets a role, and disables the role control on an unselected row', () => {
    const { getByRole, calls } = renderPicker();
    const radiohead = getByRole('group', { name: 'Role for Radiohead' });
    fireEvent.click(radiohead.querySelectorAll('button')[1]!);
    assert.deepEqual(calls.setTier, [['a', 'support']]);
    const phoebe = getByRole('group', { name: 'Role for Phoebe Bridgers' });
    assert.ok((phoebe.querySelector('button') as HTMLButtonElement).disabled);
    // Clicking the role control does not toggle the row.
    assert.equal(calls.toggle, undefined);
  });

  it('filters rows and clears the filter', () => {
    const { getByLabelText, getAllByTestId, getByText, getByRole, queryAllByTestId } = renderPicker();
    fireEvent.change(getByLabelText('Filter artists'), { target: { value: 'phoebe' } });
    assert.equal(getAllByTestId('festival-lineup-row').length, 1);
    fireEvent.change(getByLabelText('Filter artists'), { target: { value: 'zzz' } });
    assert.equal(queryAllByTestId('festival-lineup-row').length, 0);
    assert.ok(getByText('No artists match your filter.'));
    fireEvent.click(getByRole('button', { name: 'Clear filter' }));
    assert.equal(getAllByTestId('festival-lineup-row').length, 2);
  });

  it('offers select all and deselect all, and shows the count', () => {
    const { getByRole, getByText, calls } = renderPicker();
    fireEvent.click(getByRole('button', { name: 'Select all artists' }));
    fireEvent.click(getByRole('button', { name: 'Deselect all artists' }));
    assert.equal(calls.selectAll?.length, 1);
    assert.equal(calls.deselectAll?.length, 1);
    assert.ok(getByText('selected'));
  });

  it('submits, and disables submit with nothing selected or while saving', () => {
    const a = renderPicker();
    fireEvent.click(a.getByRole('button', { name: 'Add to show' }));
    assert.equal(a.calls.submit?.length, 1);
    cleanup();
    const b = renderPicker({ selected: new Set<string>() } as Partial<FestivalLineupFlow>);
    assert.ok((b.getByRole('button', { name: 'Add to show' }) as HTMLButtonElement).disabled);
    assert.ok(b.getByText('None selected'));
    cleanup();
    const c = renderPicker({ phase: 'submitting', error: 'Save failed', isMatching: true } as Partial<FestivalLineupFlow>);
    assert.ok((c.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled);
    assert.equal(c.getByRole('alert').textContent, 'Save failed');
    assert.ok(c.getByText('matching…'));
  });

  it('shows an empty lineup message', () => {
    const { getByText } = renderPicker({ rows: [], selected: new Set<string>() } as Partial<FestivalLineupFlow>);
    assert.ok(getByText(/Couldn't read a lineup/));
  });

  it('edits a name inline: typed name, search result, Enter and Escape', async () => {
    search.local = [{ id: 'p1', name: 'Radiohead UK', imageUrl: null, ticketmasterAttractionId: 'K9', musicbrainzId: 'mb' }];
    search.tm = [
      { tmAttractionId: 'K9', name: 'Radiohead UK', imageUrl: null, musicbrainzId: 'mb' },
      { tmAttractionId: 'K10', name: 'Radiohead Tribute', imageUrl: 'https://x/t.jpg', musicbrainzId: null },
    ];
    const { getByRole, getByLabelText, queryByLabelText, getByText, calls } = renderPicker();

    fireEvent.click(getByRole('button', { name: 'Edit Radiohead' }));
    const input = getByLabelText('Search artist name') as HTMLInputElement;
    assert.equal(input.value, 'Radiohead');
    // Results are deduped across library and Ticketmaster.
    await waitFor(() => assert.ok(getByText('Radiohead Tribute')));
    assert.ok(getByText('LIBRARY'));
    assert.ok(getByText('TM'));
    fireEvent.click(getByText('Radiohead Tribute'));
    assert.deepEqual(calls.setRowName?.[0], [
      'a',
      'Radiohead Tribute',
      { tmAttractionId: 'K10', name: 'Radiohead Tribute', imageUrl: 'https://x/t.jpg', musicbrainzId: null },
    ]);

    fireEvent.click(getByRole('button', { name: 'Edit Radiohead' }));
    fireEvent.change(getByLabelText('Search artist name'), { target: { value: 'Thom Yorke' } });
    fireEvent.click(getByRole('button', { name: 'Use typed name as-is' }));
    assert.deepEqual(calls.setRowName?.[1], ['a', 'Thom Yorke', null]);

    fireEvent.click(getByRole('button', { name: 'Edit Radiohead' }));
    fireEvent.keyDown(getByLabelText('Search artist name'), { key: 'Enter' });
    assert.equal((calls.setRowName?.[2] as unknown[])[1], 'Radiohead UK');

    fireEvent.click(getByRole('button', { name: 'Edit Radiohead' }));
    fireEvent.keyDown(getByLabelText('Search artist name'), { key: 'Escape' });
    assert.equal(queryByLabelText('Search artist name'), null);

    fireEvent.click(getByRole('button', { name: 'Edit Radiohead' }));
    fireEvent.click(getByRole('button', { name: 'Cancel edit' }));
    assert.equal(queryByLabelText('Search artist name'), null);
  });

  it('keeps focus inside the modal when a control it was on goes away', () => {
    let closed = 0;
    function Stateful() {
      const [selected, setSelected] = useState(new Set(['a']));
      const { flow } = makeFlow({
        selected,
        selectAll: () => setSelected(new Set(['a', 'b'])),
        deselectAll: () => setSelected(new Set()),
      } as Partial<FestivalLineupFlow>);
      return <Modal open onClose={() => { closed += 1; }} flow={flow} submitLabel="Add" />;
    }
    const { getByRole, getByLabelText, queryByRole } = render(<Stateful />);
    const dialog = getByRole('dialog');

    // Select all unmounts itself; focus lands on Deselect all.
    fireEvent.click(getByRole('button', { name: 'Select all artists' }));
    assert.equal(queryByRole('button', { name: 'Select all artists' }), null);
    assert.equal(document.activeElement, getByRole('button', { name: 'Deselect all artists' }));

    // Deselect all unmounts itself; focus lands on Select all.
    fireEvent.click(getByRole('button', { name: 'Deselect all artists' }));
    assert.equal(queryByRole('button', { name: 'Deselect all artists' }), null);
    assert.equal(document.activeElement, getByRole('button', { name: 'Select all artists' }));

    // Clear unmounts itself; focus lands on the filter.
    fireEvent.change(getByLabelText('Filter artists'), { target: { value: 'radio' } });
    fireEvent.click(getByRole('button', { name: 'Clear filter' }));
    assert.equal(document.activeElement, getByLabelText('Filter artists'));

    // Escape in the inline search closes the search, not the modal, and
    // focus goes back to the row's Edit button.
    fireEvent.click(getByRole('button', { name: 'Edit Radiohead' }));
    fireEvent.keyDown(getByLabelText('Search artist name'), { key: 'Escape' });
    assert.equal(closed, 0);
    assert.equal(document.activeElement, getByRole('button', { name: 'Edit Radiohead' }));
    assert.ok(dialog.contains(document.activeElement));

    // Focus is still in the dialog, so its Escape still closes it.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    assert.equal(closed, 1);
  });

  it('keeps the typed name on Enter when nothing matches', async () => {
    const { getByRole, getByLabelText, getByText, calls } = renderPicker();
    fireEvent.click(getByRole('button', { name: 'Edit Radiohead' }));
    fireEvent.change(getByLabelText('Search artist name'), { target: { value: 'X' } });
    await waitFor(() => assert.ok(getByText('Type at least 2 characters…')));
    fireEvent.keyDown(getByLabelText('Search artist name'), { key: 'Enter' });
    assert.deepEqual(calls.setRowName?.[0], ['a', 'X', null]);
  });

  it('reorders rows by drag and drop', () => {
    const { getAllByTestId, calls } = renderPicker();
    const [first, second] = getAllByTestId('festival-lineup-row');
    const dataTransfer = { setData: () => {}, effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(first!, { dataTransfer });
    fireEvent.dragOver(second!, { dataTransfer });
    fireEvent.drop(second!, { dataTransfer });
    const next = calls.reorder?.[0]?.[0] as FestivalLineupRow[];
    assert.deepEqual(next.map((r) => r.id), ['b', 'a']);
    // Dropping a row on itself does nothing.
    fireEvent.dragStart(first!, { dataTransfer });
    fireEvent.drop(first!, { dataTransfer });
    fireEvent.dragEnd(first!, { dataTransfer });
    assert.equal(calls.reorder?.length, 1);
  });
});
