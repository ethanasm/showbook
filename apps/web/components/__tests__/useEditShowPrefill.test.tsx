/**
 * Opening a saved show in the form must bring back everyone on its lineup:
 * `shows.update` deletes whoever the form leaves out.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderHook } from '@testing-library/react';
import { useEditShowPrefill } from '../../app/(app)/add/useEditShowPrefill';
import type { HeadlinerData, PerformerData } from '../../app/(app)/add/types';
import { lineupToSave } from '../../lib/add-lineup';

const row = (name: string, role: string, sortOrder: number) => ({
  role,
  sortOrder,
  characterName: null,
  performer: { id: `id-${name}`, name, musicbrainzId: null, imageUrl: null },
});

function prefill(
  kind: 'festival' | 'theatre',
  productionName: string | null,
  showPerformers: ReturnType<typeof row>[],
) {
  const form = {
    headliner: { name: '' } as HeadlinerData,
    performers: [] as PerformerData[],
    productionName: '',
  };
  const noop = () => {};
  const data = {
    kind, date: '2024-08-09', endDate: null, seat: null, pricePaid: null, ticketCount: 1,
    tourName: null, productionName, notes: null, state: 'past', showPerformers,
    venue: { name: 'Park', city: 'SF' },
  };
  renderHook(() =>
    useEditShowPrefill({
      data,
      setKind: noop, setDate: noop, setEndDate: noop, setSeat: noop, setPricePaid: noop,
      setTicketCount: noop, setTourName: noop, setSetlistsByPerformer: noop, setNotes: noop,
      setHeadlinerName: noop, setVenue: noop, setVenueQuery: noop, setCastMembers: noop,
      setHeadliner: (v) => { form.headliner = v; },
      setPerformers: (v) => { form.performers = v; },
      setProductionName: (v) => { form.productionName = v; },
    }),
  );
  return form;
}

describe('useEditShowPrefill', () => {
  it('keeps both of two headliners saved in the first spot', () => {
    const form = prefill('festival', 'Big Weekend', [
      row('Radiohead', 'headliner', 0),
      row('SZA', 'headliner', 0),
      row('Mitski', 'support', 1),
    ]);
    const saved = lineupToSave({
      kind: 'festival',
      headliner: form.headliner,
      performers: form.performers,
      titles: [form.productionName],
    });
    assert.deepEqual(saved.map((p) => [p.name, p.role, p.sortOrder]), [
      ['Radiohead', 'headliner', 0],
      ['SZA', 'headliner', 1],
      ['Mitski', 'support', 2],
    ]);
  });

  it('reads the title of a watched play as its title, not as its lead', () => {
    const form = prefill('theatre', null, [row('Hadestown', 'headliner', 0)]);
    assert.equal(form.productionName, 'Hadestown');
    assert.equal(form.headliner.name, '');
    assert.deepEqual(form.performers, []);
  });
});
