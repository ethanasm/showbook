/**
 * Unit tests for the spend section of the morning health email
 * (`health-check/spend.ts`). The report, the label lookup and the prune are
 * injected, so nothing here touches a database.
 */

import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';

mock.module('@showbook/db', {
  namedExports: {
    db: {},
    users: { id: 'id', email: 'email', name: 'name' },
  },
});
mock.module('@showbook/api', {
  namedExports: {
    dailySpendReport: async () => {
      throw new Error('default report must not be used in this test');
    },
    pruneOldSpendCounters: async () => 0,
  },
});
mock.module('@showbook/observability', {
  namedExports: {
    child: () => ({
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      debug: () => undefined,
    }),
  },
});

let loadSpendSummary: typeof import('../health-check/spend').loadSpendSummary;
let previousUtcDay: typeof import('../health-check/spend').previousUtcDay;
let TOP_SPENDERS: number;

before(async () => {
  ({ loadSpendSummary, previousUtcDay, TOP_SPENDERS } = await import('../health-check/spend'));
});

function report(users: Array<{ userId: string; spentUsd: number; capReached: boolean }>) {
  const systemUsd = 0.5;
  return {
    day: '2026-12-11',
    budgetUsd: 2,
    totalUsd: systemUsd + users.reduce((s, u) => s + u.spentUsd, 0),
    systemUsd,
    systemBudgetUsd: 2,
    users,
  };
}

const labelsFrom = (map: Record<string, string>) => async (ids: string[]) =>
  new Map(ids.filter((id) => id in map).map((id) => [id, map[id]!]));

describe('previousUtcDay', () => {
  it('is the UTC day before the run, across a month boundary', () => {
    assert.equal(
      previousUtcDay(new Date('2026-12-12T12:00:00Z')).toISOString().slice(0, 10),
      '2026-12-11',
    );
    assert.equal(
      previousUtcDay(new Date('2027-01-01T00:30:00Z')).toISOString().slice(0, 10),
      '2026-12-31',
    );
  });
});

describe('loadSpendSummary', () => {
  it('asks for yesterday and lists the top five spenders and everyone who hit the cap', async () => {
    const users = [
      { userId: 'u1', spentUsd: 2, capReached: true },
      { userId: 'u2', spentUsd: 1.5, capReached: false },
      { userId: 'u3', spentUsd: 1.2, capReached: false },
      { userId: 'u4', spentUsd: 0.9, capReached: false },
      { userId: 'u5', spentUsd: 0.4, capReached: false },
      { userId: 'u6', spentUsd: 0.1, capReached: false },
      // Refused on a call bigger than what was left, having spent little.
      { userId: 'u7', spentUsd: 0, capReached: true },
    ];
    const asked: string[] = [];
    let pruned = 0;
    const summary = await loadSpendSummary(new Date('2026-12-12T12:00:00Z'), {
      report: async (day) => {
        asked.push(day!.toISOString().slice(0, 10));
        return report(users);
      },
      labels: labelsFrom({
        u1: 'one@example.com',
        u2: 'two@example.com',
        u3: 'three@example.com',
        u4: 'four@example.com',
        u5: 'five@example.com',
        u6: 'six@example.com',
      }),
      prune: async () => {
        pruned++;
        return 3;
      },
    });

    assert.deepEqual(asked, ['2026-12-11']);
    assert.ok(summary);
    assert.equal(summary.day, '2026-12-11');
    assert.equal(summary.capUsd, 2);
    assert.equal(summary.systemUsd, 0.5);
    assert.ok(Math.abs(summary.totalUsd - 6.6) < 1e-9);
    assert.equal(TOP_SPENDERS, 5);
    assert.deepEqual(
      summary.topUsers.map((u) => u.label),
      ['one@example.com', 'two@example.com', 'three@example.com', 'four@example.com', 'five@example.com'],
    );
    assert.equal(summary.topUsers[0]!.spentUsd, 2);
    // u7's account is gone: it still shows, under a neutral label.
    assert.deepEqual(summary.capReached, ['one@example.com', 'deleted account']);
    assert.equal(pruned, 1);
  });

  it('returns null instead of throwing when the label lookup fails', async () => {
    const summary = await loadSpendSummary(new Date('2026-12-12T12:00:00Z'), {
      report: async () => report([{ userId: 'u1', spentUsd: 1, capReached: false }]),
      labels: async () => {
        throw new Error('users table unreachable');
      },
      prune: async () => 0,
    });
    assert.equal(summary, null);
  });

  it('returns null instead of throwing when the report fails', async () => {
    const summary = await loadSpendSummary(new Date('2026-12-12T12:00:00Z'), {
      report: async () => {
        throw new Error('database is down');
      },
    });
    assert.equal(summary, null);
  });

  it('builds the section with zero users when nothing was spent', async () => {
    const summary = await loadSpendSummary(new Date('2026-12-12T12:00:00Z'), {
      report: async () => report([]),
      labels: async () => new Map(),
      prune: async () => 0,
    });
    assert.ok(summary);
    assert.deepEqual(summary.topUsers, []);
    assert.deepEqual(summary.capReached, []);
    assert.equal(summary.totalUsd, 0.5);
  });
});
