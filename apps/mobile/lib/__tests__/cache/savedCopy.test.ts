import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { savedCopy } from '../../cache/savedCopy';

const KEY = ['show'];
type Show = { entrance: string; notes?: string };

describe('savedCopy', () => {
  it('a change keeps the time the copy was read', () => {
    const client = new QueryClient();
    client.setQueryData(KEY, { entrance: 'North' }, { updatedAt: 1_000 });
    savedCopy<Show>(client, KEY).change((prev) => prev && { ...prev, notes: 'mine' });
    assert.deepEqual(client.getQueryData(KEY), { entrance: 'North', notes: 'mine' });
    assert.equal(client.getQueryState(KEY)?.dataUpdatedAt, 1_000);
  });

  it('a refused save brings back the older copy with its own time', () => {
    const client = new QueryClient();
    client.setQueryData(KEY, { entrance: 'North' }, { updatedAt: 1_000 });
    const saved = savedCopy<Show>(client, KEY);
    const before = saved.snapshot();
    // The server's newer answer arrives while the save is out.
    client.setQueryData(KEY, { entrance: 'South' }, { updatedAt: 2_000 });
    saved.rollback(before);
    assert.deepEqual(client.getQueryData(KEY), { entrance: 'North' });
    assert.equal(client.getQueryState(KEY)?.dataUpdatedAt, 1_000);
  });

  it('a show that was never read stays that way', () => {
    const client = new QueryClient();
    const saved = savedCopy<Show>(client, KEY);
    const before = saved.snapshot();
    saved.change((prev) => prev && { ...prev, notes: 'mine' });
    saved.rollback(before);
    assert.equal(client.getQueryData(KEY), undefined);
  });
});
