import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { mcpConnectionsRouter } from '../routers/mcp-connections';
import { makeFakeDb, fakeCtx, type FakeDb } from './_fake-db';

function caller(db: FakeDb, userId = 'test-user') {
  return mcpConnectionsRouter.createCaller(fakeCtx(db, userId) as never);
}

const GRANT_ID = '11111111-1111-4111-8111-111111111111';

describe('mcpConnectionsRouter (unit)', () => {
  it('list returns the active grants with client names', async () => {
    const rows = [
      { id: GRANT_ID, clientName: 'Claude', createdAt: new Date('2026-12-01'), lastUsedAt: null },
    ];
    const db = makeFakeDb({ selectResults: [rows] });
    assert.deepEqual(await caller(db).list(), rows);
    assert.equal(db._remainingSelects(), 0);
  });

  it('revoke marks an owned active grant revoked', async () => {
    const db = makeFakeDb({ updateResults: [[{ id: GRANT_ID }]] });
    assert.deepEqual(await caller(db).revoke({ id: GRANT_ID }), { revoked: true });
  });

  it('revoke throws NOT_FOUND for a grant that is not the caller\'s or already revoked', async () => {
    const db = makeFakeDb({ updateResults: [[]] });
    await assert.rejects(
      () => caller(db).revoke({ id: GRANT_ID }),
      (err: unknown) => err instanceof TRPCError && err.code === 'NOT_FOUND',
    );
  });

  it('revoke rejects a non-uuid id before touching the db', async () => {
    const db = makeFakeDb();
    await assert.rejects(
      () => caller(db).revoke({ id: 'nope' }),
      (err: unknown) => err instanceof TRPCError && err.code === 'BAD_REQUEST',
    );
  });
});
