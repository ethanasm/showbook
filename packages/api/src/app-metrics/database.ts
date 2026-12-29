/** `db.stats` and `db.slow_query`: how fast Postgres answers and what it uses. */

import { pgClient } from '@showbook/db';
import { METRICS_MARK, guarded, metricsLog, query, round, toMb } from './reading';
import { parseCgroupMemory } from './system';
import type { SystemWarnings } from './warnings';

const SLOW_QUERY_COUNT = 10;
const QUERY_TEXT_LENGTH = 300;

/**
 * This database's statements, without pg-boss's constant polling (which would
 * hide real query speed) and without the metrics' own.
 */
const APP_STATEMENTS = `pg_stat_statements
  WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
    AND query NOT LIKE '%pgboss%'
    AND query NOT LIKE '%${METRICS_MARK}%'`;

type Counters = Record<string, number>;

/**
 * What a set of ever-growing counters gained since the last sample. Undefined
 * without a last sample, or when any counter went down (Postgres reset it).
 */
export function gained<T extends Counters>(before: T | undefined, now: T): T | undefined {
  if (!before) return undefined;
  const out: Counters = {};
  for (const key of Object.keys(now)) {
    const diff = now[key]! - before[key]!;
    if (diff < 0) return undefined;
    out[key] = diff;
  }
  return out as T;
}

export interface StatementTotals {
  id: string;
  query: string;
  calls: number;
  total_ms: number;
}

type SeenStatements = Map<string, { calls: number; total_ms: number }>;

/**
 * The statements that used the most time since `before`. One that is new, or
 * whose totals went down because Postgres dropped and re-added it, ran only
 * since then, so all of it counts.
 */
export function slowestSince(before: SeenStatements, now: StatementTotals[]): StatementTotals[] {
  return now
    .map((s) => {
      const last = before.get(s.id);
      return last && s.calls >= last.calls && s.total_ms >= last.total_ms
        ? { ...s, calls: s.calls - last.calls, total_ms: s.total_ms - last.total_ms }
        : s;
    })
    .filter((s) => s.calls > 0)
    .sort((a, b) => b.total_ms - a.total_ms)
    .slice(0, SLOW_QUERY_COUNT);
}

/**
 * Postgres stores `$1` in place of each value, except in rare cases when it
 * runs out of room for statements. Quoted text left in one may be personal, so
 * the text is cut at the first quote.
 */
export function loggableQuery(text: string): string {
  return text
    .replace(/(?:'|\$(?:[A-Za-z_]\w*)?\$)[\s\S]*$/, "'?'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, QUERY_TEXT_LENGTH);
}

export class DatabaseMetrics {
  private statements?: { queries: number; exec_ms: number };
  private blocks?: { hit: number; read: number };
  private seen?: SeenStatements;

  constructor(private readonly warnings: SystemWarnings) {}

  async logStats(): Promise<void> {
    const statements = await guarded('statements', async () => {
      const [row] = await query<{ queries: number; exec_ms: number }>(
        `SELECT /* ${METRICS_MARK} */ coalesce(sum(calls), 0)::float8 AS queries,
                coalesce(sum(total_exec_time), 0)::float8 AS exec_ms
         FROM ${APP_STATEMENTS}`,
      );
      const diff = gained(this.statements, row!);
      this.statements = row!;
      return diff && { queries: diff.queries, exec_ms: round(diff.exec_ms, 2) };
    });

    const cache = await guarded('cache_hits', async () => {
      const [row] = await query<{ hit: number; read: number }>(
        `SELECT /* ${METRICS_MARK} */ blks_hit::float8 AS hit, blks_read::float8 AS read
         FROM pg_stat_database WHERE datname = current_database()`,
      );
      const diff = gained(this.blocks, row!);
      this.blocks = row!;
      const total = diff ? diff.hit + diff.read : 0;
      return diff && total > 0 ? { cache_hit_pct: round((diff.hit / total) * 100, 2) } : undefined;
    });

    const size = await guarded('size', async () => {
      const [row] = await query<{ bytes: number }>(
        `SELECT /* ${METRICS_MARK} */ pg_database_size(current_database())::float8 AS bytes`,
      );
      return { size_mb: toMb(row!.bytes) };
    });

    const connections = await guarded('connections', async () => {
      const [row] = await query<{ connections: number; max_connections: number }>(
        `SELECT /* ${METRICS_MARK} */ count(*)::int AS connections,
                current_setting('max_connections')::int AS max_connections
         FROM pg_stat_activity WHERE backend_type = 'client backend'`,
      );
      return row!;
    });

    // Read inside the database's own container. The length is needed because
    // these files report size 0; `true` gives NULL where there is no such file.
    const memory = await guarded('database_memory', async () => {
      const [row] = await query<{ current: string | null; stat: string | null }>(
        `SELECT /* ${METRICS_MARK} */
                pg_read_file('/sys/fs/cgroup/memory.current', 0, 64, true) AS current,
                pg_read_file('/sys/fs/cgroup/memory.stat', 0, 16384, true) AS stat`,
      );
      return row?.current
        ? { memory_mb: toMb(parseCgroupMemory(row.current, row.stat).usedBytes) }
        : undefined;
    });

    // Last, when the readings above have left a connection open: the pool closes
    // idle ones, and opening one takes longer than the round trip measured here.
    const ping_ms = await guarded('ping', async () => {
      const startedAt = performance.now();
      await pgClient.unsafe(`SELECT /* ${METRICS_MARK} */ 1`);
      return round(performance.now() - startedAt, 2);
    });

    // Every reading failed: the hourly warning says so, and an empty line
    // would replace the last good one on the dashboard.
    const fields = {
      ...(ping_ms === undefined ? {} : { ping_ms }),
      ...statements,
      ...size,
      ...memory,
      ...connections,
      ...cache,
    };
    if (Object.keys(fields).length > 0) {
      metricsLog.info({ event: 'db.stats', ...fields }, 'Database stats');
    }

    if (connections) {
      this.warnings.check('db_connections', {
        used: connections.connections,
        limit: connections.max_connections,
        overPct: 80,
      });
    }
  }

  /** The first call only takes the starting counts. */
  async logSlowQueries(): Promise<void> {
    const now = await guarded('slow_queries', () =>
      query<StatementTotals>(
        `SELECT /* ${METRICS_MARK} */ userid || ':' || queryid AS id, left(query, 2000) AS query,
                sum(calls)::float8 AS calls, sum(total_exec_time)::float8 AS total_ms
         FROM ${APP_STATEMENTS} AND queryid IS NOT NULL
         GROUP BY 1, 2`,
      ),
    );
    if (!now) return;
    const before = this.seen;
    this.seen = new Map(now.map((s) => [s.id, { calls: s.calls, total_ms: s.total_ms }]));
    if (!before) return;
    for (const s of slowestSince(before, now)) {
      metricsLog.info(
        {
          event: 'db.slow_query',
          query: loggableQuery(s.query),
          calls: s.calls,
          total_ms: round(s.total_ms, 2),
          avg_ms: round(s.total_ms / s.calls, 2),
        },
        'Query that used the most database time',
      );
    }
  }
}
