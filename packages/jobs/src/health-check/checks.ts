import { sql } from 'drizzle-orm';
import { db } from '@showbook/db';
import { child } from '@showbook/observability';
import { queryAxiom as defaultQueryAxiom, axiomDataset } from './axiom';
import {
  fetchCiHealth as defaultFetchCiHealth,
  type FetchCiHealthFn,
  type CiWorkflowRun,
} from './github';

const log = child({ component: 'health-check.checks' });

/**
 * Subset of `queryAxiom` that the axiom-backed checks need. Accepted as
 * a parameter so tests can inject a scripted implementation without
 * mocking module resolution.
 */
export type QueryAxiomFn = typeof defaultQueryAxiom;

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'unknown';

export interface CheckResult {
  name: string;
  status: CheckStatus;
  /** One-line summary suitable for the email subject line. */
  summary: string;
  /** Optional structured detail for the email body / Axiom log payload. */
  detail?: Record<string, unknown>;
}

// ── Axiom-backed checks ────────────────────────────────────────────────

interface FailedJobRow {
  _time: string | null;
  job: string | null;
  jobId: string | null;
  msg: string | null;
}

export async function checkFailedJobs(
  queryAxiom: QueryAxiomFn = defaultQueryAxiom,
): Promise<CheckResult> {
  const apl = `["${axiomDataset()}"]
    | where _time > ago(24h) and app == "showbook" and event == "job.failed"
    | project _time, job, jobId, msg
    | order by _time desc
    | limit 50`;

  const res = await queryAxiom<FailedJobRow>(apl);
  if (res.skipped) {
    return {
      name: 'failed_jobs',
      status: 'unknown',
      summary: 'Axiom query token unset — skipped',
    };
  }
  if (!res.ok || res.rows === null) {
    return {
      name: 'failed_jobs',
      status: 'warn',
      summary: `Axiom query failed: ${res.error ?? 'unknown error'}`,
    };
  }

  const failures = res.rows;
  return {
    name: 'failed_jobs',
    status: failures.length === 0 ? 'ok' : 'fail',
    summary:
      failures.length === 0
        ? 'No failed jobs in last 24h'
        : `${failures.length} job failure${failures.length === 1 ? '' : 's'} in last 24h`,
    detail: { failures },
  };
}

interface ScheduledExpectation {
  /** Human-readable label for the scheduled run. */
  label: string;
  /** pg-boss queue name — must match a value in `JOBS` (registry.ts).
   *  Used to look up firings in `pgboss.job`. */
  queueName: string;
  /** Lookback window in hours. Defaults to 24 for daily jobs. Weekly
   *  jobs widen this so a single missed cron firing (e.g. a deploy that
   *  pushed past the scheduled minute) doesn't immediately page —
   *  multiple consecutive misses still do. */
  windowHours?: number;
  /** Predicate run against the day-of-week (0=Sun..6=Sat) for the
   *  configured timezone. Returns true when the job is expected to have
   *  run within the window. Defaults to "every day". */
  expectedOnDay?: (dow: number) => boolean;
  /** Only scheduled where the website takes payments. */
  needsBilling?: true;
  /** Only scheduled where Apple's push key is set. */
  needsPush?: true;
  /** Without them it has next to nothing to do. */
  needsAlerts?: true;
}

const SCHEDULED_EXPECTATIONS: readonly ScheduledExpectation[] = [
  { label: 'shows-nightly', queueName: 'shows/nightly' },
  { label: 'setlist-retry', queueName: 'enrichment/setlist-retry' },
  { label: 'backfill-performer-images', queueName: 'backfill/performer-images' },
  { label: 'backfill-venue-photos', queueName: 'backfill/venue-photos' },
  { label: 'find-notices', queueName: 'notices/find', needsAlerts: true },
  { label: 'daily-digest', queueName: 'notifications/daily-digest' },
  // Discover ingest is now scheduled `0 5 * * *` — daily (was weekly,
  // Mondays only). Treated like any other daily cron: a missing firing in
  // the last 24h flags.
  { label: 'discover-ingest', queueName: 'discover/ingest' },
  // Spotify's terms give five days to delete a removed connection's data.
  { label: 'spotify-purge', queueName: 'spotify/purge-revoked-tokens' },
  // UK law, and the subscribe page, set a day for these.
  {
    label: 'renewal-reminders',
    queueName: 'billing/renewal-reminders',
    needsBilling: true,
  },
  // Every minute, so an hour without one is an outage.
  { label: 'push', queueName: 'push/deliver', windowHours: 1, needsPush: true },
];

interface ScheduleLatestRow {
  name: string | null;
  latest: string | Date | null;
}

/**
 * Source of truth: `pgboss.job`. pg-boss v10 removed the separate
 * `pgboss.archive` table — completed and failed jobs now stay in
 * `pgboss.job` (subject to the per-queue `retention_seconds`, defaulting
 * to 14 days) until the maintenance loop deletes them. The old UNION
 * against `pgboss.archive` therefore raised `relation "pgboss.archive"
 * does not exist` (SQLSTATE 42P01) on every health-check run after the
 * v12 upgrade, surfacing as a `missed_schedules` warn on the daily
 * health email. For every expected scheduled queue, look up the most
 * recent firing and flag those whose latest run is outside the
 * per-schedule window. The DB-backed check answers the narrower
 * question — "did pg-boss fire the cron?" — independent of whether the
 * resulting log line reached Axiom.
 */
export async function checkMissedSchedules(
  now: Date = new Date(),
  billing = false,
  push = false,
  alerts = false,
): Promise<CheckResult> {
  const etDow = etDayOfWeek(now);
  const expected = SCHEDULED_EXPECTATIONS.filter(
    (e) => (e.expectedOnDay?.(etDow) ?? true) && (billing || !e.needsBilling) && (push || !e.needsPush) && (alerts || !e.needsAlerts),
  );

  if (expected.length === 0) {
    return {
      name: 'missed_schedules',
      status: 'ok',
      summary: 'No schedules expected today',
      detail: { missing: [], expected: [] },
    };
  }

  const queueNames = expected.map((e) => e.queueName);
  const maxWindowHours = expected.reduce(
    (acc, e) => Math.max(acc, e.windowHours ?? 24),
    24,
  );
  // postgres-js encodes bind params by `Buffer.byteLength`, which crashes
  // on a Date instance with "string argument must be of type string or an
  // instance of Buffer". Bind as an ISO string and let postgres cast to
  // timestamptz at the boundary.
  const sinceThresholdIso = new Date(
    now.getTime() - maxWindowHours * 60 * 60 * 1000,
  ).toISOString();

  // Drizzle's `sql` template expands a JS array as a parenthesised tuple
  // (`($1, $2, …)`), which postgres reads as a record literal — `name = ANY((…))`
  // then fails with "operator does not exist: text = record". Build an
  // ARRAY[…] expression explicitly so each name binds as its own text param.
  const queueNamesSql = sql`ARRAY[${sql.join(
    queueNames.map((n) => sql`${n}`),
    sql`, `,
  )}]`;
  let rows: ScheduleLatestRow[];
  try {
    const result = await db.execute(sql`
      SELECT name, MAX(created_on) AS latest
      FROM pgboss.job
      WHERE name = ANY(${queueNamesSql}) AND created_on > ${sinceThresholdIso}
      GROUP BY name
    `);
    rows =
      (result as unknown as { rows?: ScheduleLatestRow[] }).rows ??
      (result as unknown as ScheduleLatestRow[]);
  } catch (err) {
    log.error(
      { err, event: 'health.check.missed_schedules.query_failed' },
      'pgboss.job query failed',
    );
    return {
      name: 'missed_schedules',
      status: 'warn',
      summary: `Could not inspect pgboss.job: ${formatErrSummary(err)}`,
    };
  }

  const latestByQueue = new Map<string, number>();
  for (const r of rows) {
    if (!r.name || !r.latest) continue;
    const ts =
      r.latest instanceof Date ? r.latest.getTime() : new Date(r.latest).getTime();
    if (!Number.isFinite(ts)) continue;
    latestByQueue.set(r.name, ts);
  }

  const nowMs = now.getTime();
  const missing: string[] = [];
  for (const exp of expected) {
    const windowMs = (exp.windowHours ?? 24) * 60 * 60 * 1000;
    const latest = latestByQueue.get(exp.queueName);
    if (latest === undefined || latest < nowMs - windowMs) {
      missing.push(exp.label);
    }
  }

  return {
    name: 'missed_schedules',
    status: missing.length === 0 ? 'ok' : 'fail',
    summary:
      missing.length === 0
        ? 'All expected scheduled jobs ran in their window'
        : `Missing scheduled runs: ${missing.join(', ')}`,
    detail: { missing, expected: expected.map((e) => e.label) },
  };
}

interface ErrorVolumeRow {
  event: string | null;
  component: string | null;
  cnt: number | null;
}

export async function checkErrorVolume(
  queryAxiom: QueryAxiomFn = defaultQueryAxiom,
): Promise<CheckResult> {
  const apl = `["${axiomDataset()}"]
    | where _time > ago(24h) and app == "showbook" and level == "error"
    | summarize cnt = count() by event, component
    | order by cnt desc
    | limit 10`;

  const res = await queryAxiom<ErrorVolumeRow>(apl);
  if (res.skipped) {
    return {
      name: 'error_volume',
      status: 'unknown',
      summary: 'Axiom query token unset — skipped',
    };
  }
  if (!res.ok || res.rows === null) {
    return {
      name: 'error_volume',
      status: 'warn',
      summary: `Axiom query failed: ${res.error ?? 'unknown error'}`,
    };
  }

  const total = res.rows.reduce((sum, r) => sum + Number(r.cnt ?? 0), 0);
  // Threshold is intentionally lenient — anything that warrants paging
  // already shows up under failed_jobs / missed_schedules. This gauge
  // surfaces noisy regressions (e.g. a flap on geocode.* after a config
  // change) without crying wolf on routine retries.
  const status: CheckStatus =
    total === 0 ? 'ok' : total < 50 ? 'ok' : total < 250 ? 'warn' : 'fail';
  return {
    name: 'error_volume',
    status,
    summary: `${total} error log${total === 1 ? '' : 's'} in last 24h${
      res.rows[0] && total > 0 ? ` (top: ${res.rows[0].event ?? '(unset)'})` : ''
    }`,
    detail: { total, top: res.rows },
  };
}

/**
 * Events that mean something is broken however few of them there are, so
 * `error_volume` would call them noise. The same list drives the "Critical
 * event" Axiom monitor, so change both. `job.failed` is on that list too and
 * is left to `failed_jobs`, which already fails on one.
 */
export const CRITICAL_EVENTS = [
  // Someone was about to be told it was saved, and it wasn't.
  'save.lost',
  'show_pass.lost',
  'spend.meter_unavailable',
  'spend.backstop.tripped',
  'pgboss.boot.failed',
  'env.validate.failed',
  'health.check.email.failed',
  // The settings are wrong, so nothing is sold and nobody is locked.
  'subscription.mode_refused',
  'billing.sold_elsewhere',
  // Someone is owed money.
  'billing.withdrawal.refund_failed',
  'billing.withdrawal.unsettled',
  // Someone in the UK is about to pay for a year without the reminder.
  'billing.reminder.overdue',
] as const;

/** A provider limit at 80%: worth a look, but nothing has broken yet. */
const LIMIT_WARNING_EVENT = 'limit.warning';

interface CriticalEventRow {
  event: string | null;
  cnt: number | null;
}

export async function checkCriticalEvents(
  queryAxiom: QueryAxiomFn = defaultQueryAxiom,
): Promise<CheckResult> {
  const events = [...CRITICAL_EVENTS, LIMIT_WARNING_EVENT].map((e) => `"${e}"`).join(', ');
  // 25 hours, not 24: a run that starts a little late must not leave a gap
  // that yesterday's `health.check.email.failed` can fall into.
  const apl = `["${axiomDataset()}"]
    | where _time > ago(25h) and app == "showbook" and event in (${events})
    | summarize cnt = count() by event
    | order by cnt desc`;

  const res = await queryAxiom<CriticalEventRow>(apl);
  if (res.skipped) {
    return {
      name: 'critical_events',
      status: 'unknown',
      summary: 'Axiom query token unset — skipped',
    };
  }
  if (!res.ok || res.rows === null) {
    return {
      name: 'critical_events',
      status: 'warn',
      summary: `Axiom query failed: ${res.error ?? 'unknown error'}`,
    };
  }

  const found = res.rows
    .map((r) => ({ event: r.event ?? '(unset)', count: Number(r.cnt ?? 0) }))
    .filter((r) => r.count > 0);
  const critical = found.some((r) => r.event !== LIMIT_WARNING_EVENT);
  const list = found.map((r) => `${r.event} (${r.count})`).join(', ');
  return {
    name: 'critical_events',
    status: critical ? 'fail' : found.length > 0 ? 'warn' : 'ok',
    summary:
      found.length === 0
        ? 'No critical events in the last day'
        : critical
          ? `Critical events in the last day: ${list}`
          : `A provider limit passed 80%: ${list}`,
    detail: { events: found },
  };
}

const BUDGET_EVENTS = ['album_metadata_fill.budget_exhausted', 'scrape.budget_exhausted'];

/** Running out of time once is normal: the next night starts where it stopped. Twice running means it can't keep up. */
export async function checkJobBudgets(queryAxiom: QueryAxiomFn = defaultQueryAxiom): Promise<CheckResult> {
  const name = 'job_budgets';
  const res = await queryAxiom<{ event: string; nights: number }>(`["${axiomDataset()}"]
    | where _time > ago(49h) and app == "showbook" and event in (${BUDGET_EVENTS.map((e) => `"${e}"`).join(', ')})
    | summarize nights = dcount(bin(_time, 1d)) by event`);
  if (res.skipped) return { name, status: 'unknown', summary: 'Axiom query token unset — skipped' };
  if (!res.ok || res.rows === null) {
    return { name, status: 'warn', summary: `Axiom query failed: ${res.error ?? 'unknown error'}` };
  }
  const behind = res.rows.filter((row) => Number(row.nights) >= 2).map((row) => row.event.split('.')[0]!);
  return behind.length === 0
    ? { name, status: 'ok', summary: 'No job ran out of time two nights running' }
    : { name, status: 'warn', summary: `Ran out of time two nights running: ${behind.join(', ')}`, detail: { alert: 'action', behind } };
}

/**
 * The host's nightly backup script logs `backup.ok` or `backup.failed` itself,
 * because a job in this app couldn't say that the app's own server is broken.
 * 24 hours, not more: the backup runs at 10:30 UTC and this check at 11:00 or
 * 12:00 UTC, so yesterday's backup has to fall outside the window for a
 * missing one to show the same morning.
 */
export async function checkBackup(
  queryAxiom: QueryAxiomFn = defaultQueryAxiom,
): Promise<CheckResult> {
  const apl = `["${axiomDataset()}"]
    | where _time > ago(24h) and app == "showbook" and service == "showbook-backup" and env == "production" and event in ("backup.ok", "backup.failed")
    | summarize last = max(_time) by event
    | order by last desc`;

  const res = await queryAxiom<{ event: string | null; last: string | null }>(apl);
  if (res.skipped) {
    return {
      name: 'backup',
      status: 'unknown',
      summary: 'Axiom query token unset — skipped',
    };
  }
  if (!res.ok || res.rows === null) {
    return {
      name: 'backup',
      status: 'warn',
      summary: `Axiom query failed: ${res.error ?? 'unknown error'}`,
    };
  }

  // The newest decides, so a good run by hand can't hide a failed night after it.
  const newest = res.rows[0];
  const good = newest?.event === 'backup.ok';
  return {
    name: 'backup',
    status: good ? 'ok' : 'fail',
    summary: good
      ? 'The database was backed up in the last day'
      : newest
        ? 'The newest database backup failed'
        : 'No database backup was logged in the last day',
    detail: { newest: newest?.event ?? null, loggedAt: newest?.last ?? null },
  };
}

// ── DB-backed checks (work without Axiom) ──────────────────────────────

export async function checkDatabaseConnectivity(): Promise<CheckResult> {
  try {
    await db.execute(sql`select 1`);
    return {
      name: 'database',
      status: 'ok',
      summary: 'Postgres reachable',
    };
  } catch (err) {
    log.error({ err, event: 'health.check.database.failed' }, 'DB ping failed');
    return {
      name: 'database',
      status: 'fail',
      summary: `Postgres unreachable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Can the spend meter use its counters? When it can't, every paid Places and
 * Groq call is refused for capped accounts and nightly jobs, and the
 * count-based limits count in this process's memory only. That ran unnoticed from 2026-12-13 to
 * 2026-12-29, because a few error lines a day stay under `error_volume`.
 */
export async function checkCostMeter(
  ready: () => Promise<boolean>,
): Promise<CheckResult> {
  const ok = await ready().catch(() => false);
  return ok
    ? { name: 'cost_meter', status: 'ok', summary: 'Spend counters ready' }
    : {
        name: 'cost_meter',
        status: 'fail',
        summary: 'Spend counters unavailable: paid API calls are being refused',
      };
}

interface QueueRow {
  failed: number;
  active_stuck: number;
  active_total: number;
  retry: number;
}

interface QueueFailureRow {
  name: string;
  failed: number;
}

export async function checkPgBossQueue(): Promise<CheckResult> {
  try {
    // Failed-job count is bounded to the last 24h. pg-boss v12 keeps
    // terminally-failed rows in `pgboss.job` for the per-queue retention
    // (7–14 days) before the maintenance loop deletes them, so an
    // un-bounded `state = 'failed'` count surfaces failures from nights
    // *days* ago — long after the underlying bug was fixed — and trips
    // the morning warning every day until the rows age out. Worse, it
    // contradicts the `failed_jobs` check (Axiom, 24h window), which goes
    // green the morning after a fix lands while this check stays yellow.
    // Bounding on `completed_on` (set when a job enters the terminal
    // `failed` state; `created_on` is the fallback for the rare row that
    // failed before `started_on` was stamped) keeps the two checks
    // consistent: this gauge answers "did a job fail *last night*?", not
    // "is there any failed row still in the table?". Stuck / active /
    // retry counts stay un-bounded — those are inherently current state.
    const result = await db.execute(sql`
      select
        count(*) filter (where state = 'failed' and coalesce(completed_on, created_on) > now() - interval '24 hours') as failed,
        count(*) filter (where state = 'active' and created_on < now() - interval '2 hours') as active_stuck,
        count(*) filter (where state = 'active') as active_total,
        count(*) filter (where state = 'retry') as retry
      from pgboss.job
    `);
    const row = (result as unknown as { rows?: QueueRow[] }).rows?.[0] ??
      (result as unknown as QueueRow[])[0];
    if (!row) {
      return {
        name: 'pgboss_queue',
        status: 'warn',
        summary: 'pgboss.job query returned no rows',
      };
    }
    const failed = Number(row.failed);
    const stuck = Number(row.active_stuck);
    const active = Number(row.active_total);
    const retry = Number(row.retry);

    // When there are failures, drill into the top offending queue so the
    // email body answers "which job is broken?" without the operator
    // opening Axiom. Without this, a single noisy queue (e.g. corpus-fill
    // during a setlist.fm 429 storm) reports as a faceless "N failed".
    let topQueue: { name: string; failed: number } | null = null;
    if (failed > 0) {
      const breakdown = await db.execute(sql`
        select name, count(*)::int as failed
        from pgboss.job
        where state = 'failed' and coalesce(completed_on, created_on) > now() - interval '24 hours'
        group by name
        order by count(*) desc
        limit 5
      `);
      const breakdownRows =
        (breakdown as unknown as { rows?: QueueFailureRow[] }).rows ??
        (breakdown as unknown as QueueFailureRow[]);
      if (breakdownRows.length > 0) {
        const first = breakdownRows[0]!;
        topQueue = { name: first.name, failed: Number(first.failed) };
      }
      const status: CheckStatus = stuck > 0 || failed > 5 ? 'fail' : 'warn';
      const detail: Record<string, unknown> = {
        failed,
        active_stuck: stuck,
        active_total: active,
        retry,
        topQueues: breakdownRows.map((r) => ({
          name: r.name,
          failed: Number(r.failed),
        })),
      };
      const summary =
        stuck > 0
          ? `${stuck} stuck active · ${failed} failed (24h) · top: ${topQueue?.name ?? '(unknown)'} (${topQueue?.failed ?? 0})`
          : `${failed} failed (24h) · top: ${topQueue?.name ?? '(unknown)'} (${topQueue?.failed ?? 0})`;
      return { name: 'pgboss_queue', status, summary, detail };
    }

    const status: CheckStatus =
      stuck > 0 ? 'fail' : retry > 5 ? 'warn' : 'ok';
    return {
      name: 'pgboss_queue',
      status,
      summary:
        status === 'ok'
          ? 'Queue healthy'
          : `${stuck} stuck active · ${retry} retrying`,
      detail: { failed, active_stuck: stuck, active_total: active, retry },
    };
  } catch (err) {
    log.error(
      { err, event: 'health.check.pgboss.failed' },
      'pgboss.job inspection failed',
    );
    return {
      name: 'pgboss_queue',
      status: 'warn',
      summary: `Could not inspect pgboss.job: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

interface FreshnessRow {
  last_discovered: string | Date | null;
}

export async function checkDataFreshness(): Promise<CheckResult> {
  try {
    const result = await db.execute(sql`
      select max(discovered_at) as last_discovered from announcements
    `);
    const row = (result as unknown as { rows?: FreshnessRow[] }).rows?.[0] ??
      (result as unknown as FreshnessRow[])[0];
    const last = row?.last_discovered;
    if (!last) {
      return {
        name: 'data_freshness',
        status: 'warn',
        summary: 'No announcements have ever been discovered',
      };
    }
    const lastMs = last instanceof Date ? last.getTime() : new Date(last).getTime();
    const ageHours = (Date.now() - lastMs) / (1000 * 60 * 60);
    // Discover ingest runs daily, so fresh announcements should land
    // every day or two; a few quiet days (nothing new on TM) is still
    // normal, so we don't flag until the gap is multi-day. (Was 8d/14d
    // when discover was a weekly Monday-only cron.)
    const status: CheckStatus =
      ageHours < 3 * 24 ? 'ok' : ageHours < 7 * 24 ? 'warn' : 'fail';
    return {
      name: 'data_freshness',
      status,
      summary: `Last announcement discovered ${formatAge(ageHours)} ago`,
      detail: { lastDiscoveredAt: new Date(lastMs).toISOString(), ageHours },
    };
  } catch (err) {
    return {
      name: 'data_freshness',
      status: 'warn',
      summary: `Could not query announcements: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

interface StalledScrapeRow {
  cnt: number;
}

export async function checkStalledScrapes(): Promise<CheckResult> {
  try {
    const result = await db.execute(sql`
      select count(*)::int as cnt
      from venue_scrape_runs
      where status = 'running' and started_at < now() - interval '1 hour'
    `);
    const row = (result as unknown as { rows?: StalledScrapeRow[] }).rows?.[0] ??
      (result as unknown as StalledScrapeRow[])[0];
    const cnt = Number(row?.cnt ?? 0);
    return {
      name: 'stalled_scrapes',
      status: cnt === 0 ? 'ok' : 'warn',
      summary:
        cnt === 0
          ? 'No stalled scrape runs'
          : `${cnt} scrape run${cnt === 1 ? '' : 's'} stuck > 1h`,
      detail: { stalled: cnt },
    };
  } catch (err) {
    return {
      name: 'stalled_scrapes',
      status: 'warn',
      summary: `Could not query venue_scrape_runs: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

interface ListingAgeRow {
  source: string;
  at: Date | string;
}

/** Two missed nights, and some room for a late run. */
const LISTINGS_MAX_AGE_HOURS = 50;

/** That each venue's own website was lately read with no page failing. */
export async function checkVenueListings(
  sources: readonly { id: string }[],
  now: Date = new Date(),
): Promise<CheckResult> {
  const name = 'venue_listings';
  try {
    const result = await db.execute(sql`select source, last_read_at as at from listing_reads`);
    const rows = (result as unknown as { rows?: ListingAgeRow[] }).rows ?? (result as unknown as ListingAgeRow[]);
    const ages = sources.map(({ id }) => {
      const at = rows.find((row) => row.source === id)?.at;
      return { source: id, hours: at ? Math.round((now.getTime() - new Date(at).getTime()) / 3_600_000) : null };
    });
    const stale = ages.filter((age) => age.hours === null || age.hours > LISTINGS_MAX_AGE_HOURS);
    return {
      name,
      status: stale.length === 0 ? 'ok' : 'warn',
      summary:
        stale.length === 0
          ? 'Every venue website was read in the last two days'
          : `Not fully read: ${stale.map((age) => `${age.source} (${age.hours === null ? 'never' : `${age.hours}h ago`})`).join(', ')}`,
      detail: { ages, ...(stale.length > 0 && { alert: 'action' }) },
    };
  } catch (err) {
    return { name, status: 'warn', summary: `Could not query listing_reads: ${formatErrSummary(err)}` };
  }
}

/** Ethan testing, and one of Apple's reviewers. More than that is worth a look. */
export const EXPECTED_TEST_ACCOUNTS = 2;

/**
 * How many accounts have a running App Store test purchase and pay for nothing.
 * TestFlight and App Review make those. The dates follow `hasEnded` in
 * packages/api/src/subscription.ts: one that will renew, with no failed payment, runs
 * a day longer. Only the latest 10 open the app, but all of them count here, so that
 * a flood of them shows.
 */
export async function checkTestPurchases(): Promise<CheckResult> {
  try {
    const running = (row: string) => sql.raw(
      `${row}.expires_at > now() - case
        when ${row}.will_renew and ${row}.payment_failed_at is null then interval '24 hours'
        else interval '0'
      end`,
    );
    const result = await db.execute(sql`
      select count(distinct test.user_id)::int as cnt
      from user_subscriptions test
      where test.store = 'app_store' and test.sandbox and ${running('test')}
        and not exists (
          select 1 from user_subscriptions paid
          where paid.user_id = test.user_id and not paid.sandbox and ${running('paid')}
        )
    `);
    const row = (result as unknown as { rows?: { cnt: number }[] }).rows?.[0] ??
      (result as unknown as { cnt: number }[])[0];
    const count = Number(row?.cnt ?? 0);
    return {
      name: 'test_purchases',
      status: count > EXPECTED_TEST_ACCOUNTS ? 'warn' : 'ok',
      summary: `${count} account${count === 1 ? '' : 's'} with a running test purchase`,
      detail: { count },
    };
  } catch (err) {
    log.warn({ err, event: 'health.check.test_purchases.query_failed' }, 'Could not count test purchases');
    return {
      name: 'test_purchases',
      status: 'warn',
      summary: `Could not query user_subscriptions: ${formatErrSummary(err)}`,
    };
  }
}

// ── External-API ping check ───────────────────────────────────────────

export interface ExternalPingFns {
  ticketmaster: () => Promise<unknown>;
  setlistfm: () => Promise<unknown>;
  groq: () => Promise<unknown>;
  resend: () => Promise<unknown>;
}

export async function checkExternalApis(
  pings: ExternalPingFns,
): Promise<CheckResult> {
  const entries: Array<[keyof ExternalPingFns, () => Promise<unknown>]> = [
    ['ticketmaster', pings.ticketmaster],
    ['setlistfm', pings.setlistfm],
    ['groq', pings.groq],
    ['resend', pings.resend],
  ];

  const results = await Promise.allSettled(entries.map(([, fn]) => fn()));
  const perApi: Record<string, { ok: boolean; error?: string }> = {};
  const failed: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const [name] = entries[i]!;
    const result = results[i]!;
    if (result.status === 'fulfilled') {
      perApi[name] = { ok: true };
    } else {
      const error =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
      perApi[name] = { ok: false, error };
      failed.push(name);
    }
  }

  return {
    name: 'external_apis',
    status: failed.length === 0 ? 'ok' : failed.length < entries.length ? 'warn' : 'fail',
    summary:
      failed.length === 0
        ? `All ${entries.length} external APIs reachable`
        : `${failed.length}/${entries.length} external APIs failing: ${failed.join(', ')}`,
    detail: { perApi },
  };
}

// ── CI health check (GitHub Actions) ───────────────────────────────────

/** Conclusions that mean a run is genuinely broken (vs. cancelled/skipped). */
const CI_FAIL_CONCLUSIONS = new Set(['failure', 'timed_out', 'startup_failure']);
/** Conclusions that warrant a heads-up but aren't a hard failure. */
const CI_WARN_CONCLUSIONS = new Set(['cancelled', 'action_required', 'stale']);

function classifyRun(run: CiWorkflowRun): 'fail' | 'warn' | 'ok' {
  // Still running / queued — not a failure, just unsettled.
  if (run.status !== 'completed' || run.conclusion === null) return 'ok';
  if (CI_FAIL_CONCLUSIONS.has(run.conclusion)) return 'fail';
  if (CI_WARN_CONCLUSIONS.has(run.conclusion)) return 'warn';
  return 'ok';
}

/**
 * Latest GitHub Actions run per workflow on the trunk branch, with each
 * run's per-job breakdown surfaced in `detail.ci` for the email's CI
 * section. Mirrors the Axiom-skip semantics: no token → `unknown` so the
 * operator can tell "CI is green" apart from "we couldn't ask GitHub".
 */
export async function checkCiHealth(
  fetchCi: FetchCiHealthFn = defaultFetchCiHealth,
): Promise<CheckResult> {
  const res = await fetchCi();

  if (res.skipped) {
    return {
      name: 'ci_health',
      status: 'unknown',
      summary: 'GitHub token unset — skipped',
    };
  }
  if (!res.ok || !res.data) {
    return {
      name: 'ci_health',
      status: 'warn',
      summary: `GitHub API query failed: ${res.error ?? 'unknown error'}`,
    };
  }

  const { runs, branch } = res.data;
  if (runs.length === 0) {
    return {
      name: 'ci_health',
      status: 'warn',
      summary: `No CI runs found on ${branch}`,
      detail: { ci: res.data },
    };
  }

  const failing = runs.filter((r) => classifyRun(r) === 'fail');
  const warning = runs.filter((r) => classifyRun(r) === 'warn');

  const status: CheckStatus =
    failing.length > 0 ? 'fail' : warning.length > 0 ? 'warn' : 'ok';
  const summary =
    failing.length > 0
      ? `${failing.length}/${runs.length} CI workflow${failing.length === 1 ? '' : 's'} failing on ${branch}: ${failing
          .map((r) => r.workflowName)
          .join(', ')}`
      : warning.length > 0
        ? `${warning.length}/${runs.length} CI workflow${warning.length === 1 ? '' : 's'} need attention on ${branch}: ${warning
            .map((r) => r.workflowName)
            .join(', ')}`
        : `All ${runs.length} CI workflow${runs.length === 1 ? '' : 's'} green on ${branch}`;

  return { name: 'ci_health', status, summary, detail: { ci: res.data } };
}

// ── Helpers ────────────────────────────────────────────────────────────

/**
 * Day-of-week (0=Sun..6=Sat) for the configured timezone. The cron is
 * scheduled in America/New_York, so we evaluate "expected today?" in ET
 * regardless of the host's local TZ.
 */
function etDayOfWeek(now: Date): number {
  const etStr = now.toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
  });
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[etStr] ?? 0;
}

function formatAge(hours: number): string {
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 48) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

/**
 * Build a one-line error summary suitable for the email subject /
 * check-result `summary` field. Drizzle wraps every query failure in a
 * `DrizzleQueryError` whose `.message` is `Failed query: <sql>\nparams: …`
 * — the actual postgres `code` + `message` lives on `err.cause`. Walking
 * the chain surfaces the useful bit so the email is actionable instead
 * of just showing the SQL we already know about.
 */
function formatErrSummary(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const c = cause as { code?: unknown; message?: unknown };
    if (typeof c.message === 'string' && c.message.length > 0) {
      return typeof c.code === 'string' && c.code.length > 0
        ? `${c.code} ${c.message}`
        : c.message;
    }
  }
  return err.message;
}

export const _testing = { etDayOfWeek, formatAge, formatErrSummary, SCHEDULED_EXPECTATIONS };
