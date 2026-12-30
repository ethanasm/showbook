/**
 * Read side of the spend meter for the operator: who spent what on a given
 * UTC day, and who hit the cap. Feeds the admin user list (today) and the
 * morning health email (yesterday).
 *
 * It reads `mcpbg_counters` directly. The budget library's `peek` only
 * answers for a window that is still open, and the library never deletes a
 * closed day's rows on its own, so yesterday's counters are still in the
 * table. `pruneOldSpendCounters` is the only thing that removes them, after
 * `SPEND_COUNTER_RETENTION_DAYS`.
 *
 * Without a database (unit tests, offline dev) the counters live in process
 * memory and there is nothing to report: every function answers empty.
 */

import { sql } from 'drizzle-orm';
import { db } from '@showbook/db';

import { budgetLog as log, ensureReady } from './budget';
import { pruneCarriedLimits } from './limit-carryover';
import { spendCounterKeys, systemDailyBudgetUsd, userDailyBudgetUsd } from './spend';

/** Closed days' counters are kept this long for the spend report. */
export const SPEND_COUNTER_RETENTION_DAYS = 14;

export interface UserSpend {
  userId: string;
  spentUsd: number;
  /** The user's USD meter refused at least one call that day. */
  capReached: boolean;
}

export interface DailySpendReport {
  /** The UTC day, `YYYY-MM-DD`. */
  day: string;
  /** Per-user cap in force when the report was read. */
  budgetUsd: number;
  /** Every user's spend plus the system allowance's. */
  totalUsd: number;
  /** Spend by background work on the system allowance. */
  systemUsd: number;
  systemBudgetUsd: number;
  /** Users with any spend or a cap hit, highest spend first. */
  users: UserSpend[];
}

function utcDay(day: Date): string {
  return day.toISOString().slice(0, 10);
}

function emptyReport(day: Date): DailySpendReport {
  return {
    day: utcDay(day),
    budgetUsd: userDailyBudgetUsd(),
    totalUsd: 0,
    systemUsd: 0,
    systemBudgetUsd: systemDailyBudgetUsd(),
    users: [],
  };
}

function hasDurableCounters(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

type CounterRow = { key: string; value: string | number };

function rowsOf(result: unknown): CounterRow[] {
  // postgres-js returns the rows as the result itself; node-postgres wraps
  // them in `.rows`. Accept both, like the rest of the raw-SQL call sites.
  if (Array.isArray(result)) return result as CounterRow[];
  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as CounterRow[]) : [];
}

/**
 * Spend for one UTC day. Never throws: a read failure logs
 * `spend.report_failed` and answers an empty report, so the health email
 * and the admin page still render.
 */
export async function dailySpendReport(day: Date = new Date()): Promise<DailySpendReport> {
  const report = emptyReport(day);
  if (!hasDurableCounters()) return report;
  try {
    await ensureReady();
    const keys = spendCounterKeys(day);
    const result = await db.execute(sql`
      SELECT key, value
        FROM mcpbg_counters
       WHERE key = ${keys.system}
          OR (starts_with(key, ${keys.userSpend.prefix})
              AND right(key, ${keys.userSpend.suffix.length}) = ${keys.userSpend.suffix})
          OR (starts_with(key, ${keys.capHit.prefix})
              AND right(key, ${keys.capHit.suffix.length}) = ${keys.capHit.suffix})
    `);

    const spent = new Map<string, number>();
    const capped = new Set<string>();
    const userIdOf = (key: string, parts: { prefix: string; suffix: string }) =>
      key.slice(parts.prefix.length, key.length - parts.suffix.length);

    for (const row of rowsOf(result)) {
      const value = Number(row.value) || 0;
      if (row.key === keys.system) {
        report.systemUsd = value / 1_000_000;
      } else if (row.key.startsWith(keys.userSpend.prefix)) {
        spent.set(userIdOf(row.key, keys.userSpend), value);
      } else if (value > 0) {
        capped.add(userIdOf(row.key, keys.capHit));
      }
    }

    const userIds = new Set([...spent.keys(), ...capped]);
    report.users = [...userIds]
      .map((userId) => ({
        userId,
        spentUsd: (spent.get(userId) ?? 0) / 1_000_000,
        capReached: capped.has(userId),
      }))
      .sort((a, b) => b.spentUsd - a.spentUsd || a.userId.localeCompare(b.userId));
    report.totalUsd =
      report.systemUsd + report.users.reduce((sum, u) => sum + u.spentUsd, 0);
  } catch (err) {
    log.warn({ err, event: 'spend.report_failed', day: report.day }, 'Reading the spend report failed');
    return emptyReport(day);
  }
  return report;
}

/**
 * Delete counters whose window closed more than `retentionDays` ago, and those
 * kept for deleted accounts as soon as theirs has. Returns how many of the
 * former went. Never throws.
 */
export async function pruneOldSpendCounters(
  retentionDays: number = SPEND_COUNTER_RETENTION_DAYS,
): Promise<number> {
  if (!hasDurableCounters()) return 0;
  try {
    await ensureReady();
    await pruneCarriedLimits(db);
    const result = await db.execute(sql`
      WITH gone AS (
        DELETE FROM mcpbg_counters
         WHERE expires_at < now() - make_interval(days => ${retentionDays})
        RETURNING 1
      )
      SELECT count(*)::int AS n FROM gone
    `);
    const [row] = rowsOf(result) as unknown as Array<{ n: number }>;
    return Number(row?.n) || 0;
  } catch (err) {
    log.warn({ err, event: 'spend.report_failed' }, 'Pruning old spend counters failed');
    return 0;
  }
}
