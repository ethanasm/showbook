import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Database } from '@showbook/db';
import {
  _resetUserActivityForTests,
  noteUserActive,
  recordUserActivity,
} from '../user-activity';

function recorder(fail = false) {
  const rows: Array<{ userId: string; day: string }> = [];
  const db = {
    insert: () => ({
      values: (row: { userId: string; day: string }) => ({
        onConflictDoNothing: async () => {
          rows.push(row);
          if (fail) throw new Error('down');
        },
      }),
    }),
  } as unknown as Pick<Database, 'insert'>;
  return { db, rows };
}

describe('recordUserActivity', () => {
  beforeEach(_resetUserActivityForTests);

  it('writes once per user per UTC day', async () => {
    const { db, rows } = recorder();
    const late = new Date('2026-12-29T23:59:00Z');
    await Promise.all([1, 2, 3].map(() => recordUserActivity(db, 'a', late)));
    await recordUserActivity(db, 'b', late);
    await recordUserActivity(db, 'a', new Date('2026-12-30T00:00:00Z'));
    assert.deepEqual(rows, [
      { userId: 'a', day: '2026-12-29' },
      { userId: 'b', day: '2026-12-29' },
      { userId: 'a', day: '2026-12-30' },
    ]);
  });

  it('swallows a failure and waits an hour before trying again', async () => {
    const { db, rows } = recorder(true);
    await recordUserActivity(db, 'a', new Date('2026-12-29T10:00:00Z'));
    await recordUserActivity(db, 'a', new Date('2026-12-29T10:59:00Z'));
    assert.equal(rows.length, 1);
    await recordUserActivity(db, 'a', new Date('2026-12-29T11:00:00Z'));
    assert.equal(rows.length, 2);
  });

  it('does nothing outside production', () => {
    const { db, rows } = recorder();
    noteUserActive(db, 'a');
    assert.equal(rows.length, 0);
  });
});
