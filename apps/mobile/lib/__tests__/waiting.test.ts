import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withMemory } from '@showbook/shared';
import { replaces } from '../cache/outbox-order';
import { noteWithWaiting, waitingFor } from '../cache/waiting';
import type { PendingWrite } from '../cache/outbox';

const memory = (id: string) => ({ mutation: 'shows.addMemory' as const, payload: { showId: 's', id, text: id.toUpperCase() } });
const note = (notes: string | null) => ({ mutation: 'shows.setNotes' as const, payload: { showId: 's', notes } });

describe('noteWithWaiting', () => {
  it('shows two waiting memories once each, whether or not the saved copy has them', () => {
    const server = { notes: 'X', memoryIds: [] as string[] };
    const waiting = [memory('a'), memory('b')];
    const patched = waiting.reduce<{ notes: string | null; memoryIds: string[] }>((was, w) => withMemory(was, w.payload), server);
    for (const copy of [server, withMemory(server, waiting[0]!.payload), patched]) {
      assert.equal(noteWithWaiting(copy, waiting), 'X\n\nA\n\nB');
    }
  });

  it('a whole note replaces what came before it, and a later memory goes below', () => {
    const copy = { notes: 'Y\n\nB', memoryIds: ['a', 'b'] };
    assert.equal(noteWithWaiting(copy, [memory('a'), note('Y'), memory('b')]), 'Y\n\nB');
    assert.equal(noteWithWaiting(copy, [memory('a'), note(null)]), null);
  });

  it('copes with a saved copy from before memories', () => {
    assert.equal(noteWithWaiting({ notes: 'X' }, [memory('a')]), 'X\n\nA');
    assert.equal(noteWithWaiting({}, []), null);
  });
});

describe('waiting changes', () => {
  it('are this show’s, without the refused ones', () => {
    const entry = (showId: string, refused = false) => ({ ...memory('a'), payload: { showId }, refused }) as unknown as PendingWrite;
    assert.equal(waitingFor('s', [entry('s'), entry('t'), entry('s', true)]).length, 1);
  });

  it('every memory is sent, and only the newest attendance', () => {
    assert.equal(replaces(memory('b'), memory('a')), false);
    const seen = (attendance: string) => ({ mutation: 'shows.setAttendance' as const, payload: { showId: 's', attendance } });
    assert.equal(replaces(seen('sold'), seen('missed')), true);
    assert.equal(replaces(seen('sold'), memory('a')), false);
  });
});
