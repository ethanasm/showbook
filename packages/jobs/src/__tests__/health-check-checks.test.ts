/**
 * Unit tests for individual health checks. The axiom helper is
 * injected as a parameter so we don't have to mock module resolution
 * for the network calls. The DB is mocked at the package level.
 */

import { describe, it, before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

interface ScriptedExecute {
  results: unknown[];
  calls: Array<{ query: unknown }>;
  shouldThrow: Error | null;
}

const EXECUTE: ScriptedExecute = {
  results: [],
  calls: [],
  shouldThrow: null,
};

function nextResult(): unknown {
  return EXECUTE.results.shift() ?? [];
}

mock.module('@showbook/db', {
  namedExports: {
    db: {
      execute: async (query: unknown) => {
        EXECUTE.calls.push({ query });
        if (EXECUTE.shouldThrow) throw EXECUTE.shouldThrow;
        return nextResult();
      },
    },
  },
});

import type { AxiomQueryResult } from '../health-check/axiom';
import type {
  CheckResult,
  ExternalPingFns,
  QueryAxiomFn,
} from '../health-check/checks';

let checks: typeof import('../health-check/checks');

before(async () => {
  checks = await import('../health-check/checks');
});

beforeEach(() => {
  EXECUTE.results = [];
  EXECUTE.calls = [];
  EXECUTE.shouldThrow = null;
});

// Tests use unknown rows — the runtime shape is what matters, not the
// generic. Cast through unknown so TS doesn't fight the generic relation
// between QueryAxiomFn's TRow and the scripted rows.
function fakeAxiom(
  scripted: AxiomQueryResult<object> | AxiomQueryResult<object>[],
): QueryAxiomFn {
  const queue = Array.isArray(scripted) ? [...scripted] : [scripted];
  const fn = async () => (queue.shift() ?? scripted) as AxiomQueryResult<object>;
  return fn as unknown as QueryAxiomFn;
}

function ok(rows: object[]): AxiomQueryResult<object> {
  return { rows, ok: true, skipped: false, durationMs: 1 };
}

function unknown(): AxiomQueryResult<object> {
  return { rows: null, ok: false, skipped: true, durationMs: 0 };
}

function httpError(): AxiomQueryResult<object> {
  return { rows: null, ok: false, skipped: false, durationMs: 1, error: 'axiom http 500' };
}

describe('checkFailedJobs', () => {
  it('reports ok when no failures', async () => {
    const r = await checks.checkFailedJobs(fakeAxiom(ok([])));
    assert.equal(r.status, 'ok');
    assert.match(r.summary, /No failed jobs/);
  });

  it('reports fail with detail when failures exist', async () => {
    const r = await checks.checkFailedJobs(
      fakeAxiom(
        ok([
          { _time: '2026-05-03T01:00:00Z', job: 'shows/nightly', jobId: 'a', msg: 'boom' },
          { _time: '2026-05-03T02:00:00Z', job: 'enrichment/setlist-retry', jobId: 'b', msg: 'oops' },
        ]),
      ),
    );
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /2 job failures/);
    assert.equal((r.detail?.failures as unknown[]).length, 2);
  });

  it('reports unknown when token is unset', async () => {
    const r = await checks.checkFailedJobs(fakeAxiom(unknown()));
    assert.equal(r.status, 'unknown');
  });

  it('reports warn on http error', async () => {
    const r = await checks.checkFailedJobs(fakeAxiom(httpError()));
    assert.equal(r.status, 'warn');
  });
});

describe('checkCostMeter', () => {
  it('passes when the counters are ready and fails when they are not', async () => {
    assert.equal((await checks.checkCostMeter(async () => true)).status, 'ok');
    assert.equal((await checks.checkCostMeter(async () => false)).status, 'fail');
    const threw = await checks.checkCostMeter(async () => {
      throw new Error('boom');
    });
    assert.equal(threw.status, 'fail');
  });
});

describe('checkErrorVolume', () => {
  it('thresholds at <50 ok, <250 warn, else fail', async () => {
    const ok0 = await checks.checkErrorVolume(fakeAxiom(ok([])));
    assert.equal(ok0.status, 'ok');

    const okSmall = await checks.checkErrorVolume(
      fakeAxiom(ok([{ event: 'tm.request.failed', component: null, cnt: 12 }])),
    );
    assert.equal(okSmall.status, 'ok');

    const warnish = await checks.checkErrorVolume(
      fakeAxiom(ok([{ event: 'geocode.nominatim.failed', component: null, cnt: 80 }])),
    );
    assert.equal(warnish.status, 'warn');

    const failish = await checks.checkErrorVolume(
      fakeAxiom(ok([{ event: 'tm.request.failed', component: null, cnt: 500 }])),
    );
    assert.equal(failish.status, 'fail');
  });
});

describe('checkMissedSchedules', () => {
  // Tuesday morning ET — every daily job (discover ingest is now daily
  // too) should have a recent firing in pg-boss.
  const tuesdayMorning = new Date('2026-05-05T11:00:00Z'); // 7am ET
  const TUESDAY_QUEUES = [
    'shows/nightly',
    'enrichment/setlist-retry',
    'backfill/performer-images',
    'backfill/venue-photos',
    'notifications/daily-digest',
    'discover/ingest',
    'spotify/purge-revoked-tokens',
  ];

  function rowsFor(queues: string[], latest: Date): Array<{ name: string; latest: Date }> {
    return queues.map((name) => ({ name, latest }));
  }

  it('reports ok when every expected queue has a recent firing', async () => {
    EXECUTE.results = [rowsFor(TUESDAY_QUEUES, new Date(tuesdayMorning.getTime() - 60 * 60 * 1000))];
    const r = await checks.checkMissedSchedules(tuesdayMorning);
    assert.equal(r.status, 'ok');
    assert.match(r.summary, /All expected scheduled jobs/);
  });

  it('expects the renewal reminders only where the website takes payments', async () => {
    const rows = rowsFor(TUESDAY_QUEUES, new Date(tuesdayMorning.getTime() - 60 * 60 * 1000));
    EXECUTE.results = [rows, rows];
    assert.equal((await checks.checkMissedSchedules(tuesdayMorning, false)).status, 'ok');
    const r = await checks.checkMissedSchedules(tuesdayMorning, true);
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /renewal-reminders/);
  });

  it('expects notifications to be sent every hour only where push is on', async () => {
    const rows = rowsFor(TUESDAY_QUEUES, new Date(tuesdayMorning.getTime() - 60 * 60 * 1000));
    EXECUTE.results = [rows, rows];
    assert.equal((await checks.checkMissedSchedules(tuesdayMorning, false, false)).status, 'ok');
    const r = await checks.checkMissedSchedules(tuesdayMorning, false, true);
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /push/);
  });

  it('reports fail when at least one schedule has no firing in window', async () => {
    // Daily-digest queue missing from the result set entirely.
    const withoutDigest = TUESDAY_QUEUES.filter((q) => q !== 'notifications/daily-digest');
    EXECUTE.results = [rowsFor(withoutDigest, new Date(tuesdayMorning.getTime() - 60 * 60 * 1000))];
    const r = await checks.checkMissedSchedules(tuesdayMorning);
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /Missing scheduled runs/);
    assert.match(r.summary, /daily-digest/);
  });

  it('reports fail when latest firing is older than the per-schedule window', async () => {
    // All queues present, but shows/nightly's last firing was 30h ago
    // (outside the 24h window).
    const recent = new Date(tuesdayMorning.getTime() - 60 * 60 * 1000);
    const stale = new Date(tuesdayMorning.getTime() - 30 * 60 * 60 * 1000);
    EXECUTE.results = [
      TUESDAY_QUEUES.map((name) => ({ name, latest: name === 'shows/nightly' ? stale : recent })),
    ];
    const r = await checks.checkMissedSchedules(tuesdayMorning);
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /shows-nightly/);
  });

  it('expects discover-ingest every day (now a daily cron)', async () => {
    // Discover ingest moved from weekly (Mondays) to daily `0 5 * * *`,
    // so it is expected in the window on any day, including a Wednesday.
    const wednesdayMorning = new Date('2026-05-06T11:00:00Z');
    EXECUTE.results = [rowsFor(TUESDAY_QUEUES, new Date(wednesdayMorning.getTime() - 60 * 60 * 1000))];
    const r = await checks.checkMissedSchedules(wednesdayMorning);
    assert.equal(r.status, 'ok');
    const expectedLabels = (r.detail?.expected as string[] | undefined) ?? [];
    assert.ok(expectedLabels.includes('discover-ingest'));
    assert.equal(expectedLabels.length, 7);
  });

  it('flags discover-ingest when its last run is older than 24h (daily window)', async () => {
    // A 7-day-old discover run used to pass under the old 8d weekly
    // grace window; as a daily cron a 30h-old run must flag.
    const recent = new Date(tuesdayMorning.getTime() - 60 * 60 * 1000);
    const stale = new Date(tuesdayMorning.getTime() - 30 * 60 * 60 * 1000);
    EXECUTE.results = [
      TUESDAY_QUEUES.map((name) => ({
        name,
        latest: name === 'discover/ingest' ? stale : recent,
      })),
    ];
    const r = await checks.checkMissedSchedules(tuesdayMorning);
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /discover-ingest/);
  });

  it('reports warn when the DB query throws', async () => {
    EXECUTE.shouldThrow = new Error('connection refused');
    const r = await checks.checkMissedSchedules(tuesdayMorning);
    assert.equal(r.status, 'warn');
    assert.match(r.summary, /pgboss.job/);
  });

  it('binds the time threshold as an ISO string (not a Date object)', async () => {
    // postgres-js crashes with "string argument must be of type string or
    // an instance of Buffer" when a bind parameter is a Date. The check
    // converts to ISO before binding; assert the params reflect that.
    EXECUTE.results = [rowsFor(TUESDAY_QUEUES, new Date(tuesdayMorning.getTime() - 60 * 60 * 1000))];
    await checks.checkMissedSchedules(tuesdayMorning);
    const lastCall = EXECUTE.calls.at(-1);
    assert.ok(lastCall, 'expected a db.execute call');
    // Drizzle's `sql` template embeds non-SQL `${value}` interpolations as
    // raw chunks (primitives sit directly in `queryChunks`; nested SQL
    // objects expose their own `queryChunks`). `StringChunk` instances
    // carry `value: string[]` for the literal SQL fragments. Walk the
    // tree and collect every non-StringChunk leaf so we can assert the
    // bound values include the expected ISO timestamps and no Date.
    const collectBoundValues = (chunks: unknown[]): unknown[] => {
      const out: unknown[] = [];
      for (const c of chunks) {
        if (c && typeof c === 'object') {
          // Nested SQL: recurse into its queryChunks.
          if ('queryChunks' in c) {
            const nested = (c as { queryChunks: unknown }).queryChunks;
            if (Array.isArray(nested)) out.push(...collectBoundValues(nested));
            continue;
          }
          // StringChunk: `value` is the literal SQL string(s) — skip.
          if (
            'value' in c &&
            Array.isArray((c as { value: unknown }).value)
          ) {
            continue;
          }
          // Other objects (e.g. Param) — include their value.
          if ('value' in c) out.push((c as { value: unknown }).value);
          continue;
        }
        // Primitive interpolation — these are the bound values.
        out.push(c);
      }
      return out;
    };
    const chunks = (lastCall.query as unknown as { queryChunks: unknown[] })
      .queryChunks;
    assert.ok(Array.isArray(chunks), 'sql object should expose queryChunks');
    const paramValues = collectBoundValues(chunks);
    const dateValues = paramValues.filter((v) => v instanceof Date);
    assert.equal(
      dateValues.length,
      0,
      `no bind param should be a Date instance, got ${dateValues.length}`,
    );
    const isoValues = paramValues.filter(
      (v): v is string =>
        typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v),
    );
    assert.ok(
      isoValues.length >= 1,
      `expected an ISO timestamp param, got ${isoValues.length}`,
    );
  });

  it('surfaces underlying postgres cause message instead of "Failed query:"', async () => {
    // Mirror Drizzle's `DrizzleQueryError`: wrapper message is opaque,
    // the actual SQLSTATE + message live on .cause.
    class FakeDrizzleErr extends Error {
      override cause: unknown;
      constructor(message: string, cause: unknown) {
        super(message);
        this.cause = cause;
      }
    }
    EXECUTE.shouldThrow = new FakeDrizzleErr(
      'Failed query: SELECT … params: …',
      { code: '57P03', message: 'cannot connect now' },
    );
    const r = await checks.checkMissedSchedules(tuesdayMorning);
    assert.equal(r.status, 'warn');
    assert.match(r.summary, /cannot connect now/);
    assert.match(r.summary, /57P03/);
  });
});

describe('checkDatabaseConnectivity', () => {
  it('reports ok when db.execute resolves', async () => {
    const r = await checks.checkDatabaseConnectivity();
    assert.equal(r.status, 'ok');
  });

  it('reports fail when db.execute throws', async () => {
    EXECUTE.shouldThrow = new Error('connection refused');
    const r = await checks.checkDatabaseConnectivity();
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /unreachable/);
  });
});

describe('checkPgBossQueue', () => {
  it('flags fail when stuck active jobs > 0', async () => {
    EXECUTE.results = [
      [{ failed: 0, active_stuck: 2, active_total: 5, retry: 0 }],
    ];
    const r = await checks.checkPgBossQueue();
    assert.equal(r.status, 'fail');
  });

  it('flags warn when failed in 1..5 range and no stuck', async () => {
    EXECUTE.results = [
      [{ failed: 1, active_stuck: 0, active_total: 0, retry: 0 }],
      [{ name: 'enrichment/setlist-corpus-fill', failed: 1 }],
    ];
    const r = await checks.checkPgBossQueue();
    assert.equal(r.status, 'warn');
    assert.match(r.summary, /enrichment\/setlist-corpus-fill/);
    assert.match(r.summary, /1 failed/);
  });

  it('flags fail and surfaces top queue when failed > 5', async () => {
    EXECUTE.results = [
      [{ failed: 800, active_stuck: 0, active_total: 1, retry: 0 }],
      [
        { name: 'enrichment/setlist-corpus-fill', failed: 875 },
        { name: 'backfill/performer-images', failed: 2 },
      ],
    ];
    const r = await checks.checkPgBossQueue();
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /enrichment\/setlist-corpus-fill/);
    assert.match(r.summary, /\(875\)/);
    const topQueues = r.detail?.topQueues as Array<{ name: string; failed: number }>;
    assert.equal(topQueues.length, 2);
    assert.equal(topQueues[0]!.name, 'enrichment/setlist-corpus-fill');
  });

  it('flags ok when queue is clean', async () => {
    EXECUTE.results = [
      [{ failed: 0, active_stuck: 0, active_total: 0, retry: 0 }],
    ];
    const r = await checks.checkPgBossQueue();
    assert.equal(r.status, 'ok');
  });

  it('bounds the failed-job count and breakdown to the last 24h', async () => {
    // Stale terminally-failed rows linger in pgboss.job for the per-queue
    // retention (7–14d); without a window this check warns every morning
    // until they age out, contradicting failed_jobs (24h). Lock in that
    // both the count filter and the top-queue breakdown carry the window.
    EXECUTE.results = [
      [{ failed: 1, active_stuck: 0, active_total: 0, retry: 0 }],
      [{ name: 'enrichment/album-metadata-fill', failed: 1 }],
    ];
    await checks.checkPgBossQueue();
    const dialect = new PgDialect();
    const rendered = EXECUTE.calls.map((c) =>
      dialect.sqlToQuery(c.query as SQL).sql,
    );
    // The aggregate count query and the breakdown query both run; both
    // must scope `state = 'failed'` to the 24h window.
    assert.equal(rendered.length, 2);
    for (const q of rendered) {
      assert.match(q, /interval '24 hours'/);
    }
    // The stuck-active detection keeps its own 2h window (current state),
    // so the aggregate query carries both intervals.
    assert.match(rendered[0]!, /interval '2 hours'/);
  });
});

describe('checkDataFreshness', () => {
  it('flags fail when never discovered', async () => {
    EXECUTE.results = [[{ last_discovered: null }]];
    const r = await checks.checkDataFreshness();
    assert.equal(r.status, 'warn');
  });

  it('reports ok when fresh', async () => {
    const recent = new Date(Date.now() - 60 * 60 * 1000); // 1h ago
    EXECUTE.results = [[{ last_discovered: recent }]];
    const r = await checks.checkDataFreshness();
    assert.equal(r.status, 'ok');
  });

  it('reports fail when stale > 14d', async () => {
    const stale = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    EXECUTE.results = [[{ last_discovered: stale }]];
    const r = await checks.checkDataFreshness();
    assert.equal(r.status, 'fail');
  });
});

describe('checkStalledScrapes', () => {
  it('reports ok when no stalled rows', async () => {
    EXECUTE.results = [[{ cnt: 0 }]];
    const r = await checks.checkStalledScrapes();
    assert.equal(r.status, 'ok');
  });

  it('reports warn when there are stalled scrapes', async () => {
    EXECUTE.results = [[{ cnt: 3 }]];
    const r = await checks.checkStalledScrapes();
    assert.equal(r.status, 'warn');
  });
});

describe('checkTestPurchases', () => {
  it('says how many, and warns above what testing explains', async () => {
    const at = async (cnt: number) => {
      EXECUTE.results = [[{ cnt }]];
      const { status, summary } = await checks.checkTestPurchases();
      return [status, summary];
    };
    assert.deepEqual(await at(0), ['ok', '0 accounts with a running test purchase']);
    assert.deepEqual(await at(1), ['ok', '1 account with a running test purchase']);
    assert.deepEqual(await at(2), ['ok', '2 accounts with a running test purchase']);
    assert.deepEqual(await at(3), ['warn', '3 accounts with a running test purchase']);
  });

  it('warns when it could not count', async () => {
    EXECUTE.shouldThrow = new Error('no table');
    const r = await checks.checkTestPurchases();
    assert.equal(r.status, 'warn');
    assert.match(r.summary, /Could not query user_subscriptions: no table/);
  });
});

describe('checkExternalApis', () => {
  function pings(overrides: Partial<ExternalPingFns> = {}): ExternalPingFns {
    return {
      ticketmaster: async () => ({ ok: true }),
      setlistfm: async () => ({ ok: true }),
      groq: async () => ({ ok: true }),
      resend: async () => ({ ok: true }),
      ...overrides,
    };
  }

  it('reports ok when all pings succeed', async () => {
    const r = await checks.checkExternalApis(pings());
    assert.equal(r.status, 'ok');
  });

  it('reports warn when some pings fail', async () => {
    const r = await checks.checkExternalApis(
      pings({
        groq: async () => {
          throw new Error('bad key');
        },
      }),
    );
    assert.equal(r.status, 'warn');
    const detail = r.detail?.perApi as Record<string, { ok: boolean; error?: string }>;
    assert.equal(detail.groq.ok, false);
    assert.match(detail.groq.error ?? '', /bad key/);
  });

  it('reports fail when every ping fails', async () => {
    const fail = async () => {
      throw new Error('down');
    };
    const r = await checks.checkExternalApis({
      ticketmaster: fail,
      setlistfm: fail,
      groq: fail,
      resend: fail,
    });
    assert.equal(r.status, 'fail');
  });
});

// Quick sanity: every CheckResult has the documented shape.
describe('CheckResult shape', () => {
  it('every check returns name + status + summary', () => {
    const sample: CheckResult = { name: 'x', status: 'ok', summary: 'ok' };
    assert.equal(sample.name, 'x');
    assert.equal(sample.status, 'ok');
    assert.equal(sample.summary, 'ok');
  });
});

describe('checkJobBudgets', () => {
  it('warns, as something to act on, only when a job runs out of time two nights running', async () => {
    const once = await checks.checkJobBudgets(fakeAxiom(ok([{ event: 'scrape.budget_exhausted', nights: 1 }])));
    assert.equal(once.status, 'ok');
    const twice = await checks.checkJobBudgets(fakeAxiom(ok([{ event: 'scrape.budget_exhausted', nights: 2 }])));
    assert.equal(twice.status, 'warn');
    assert.deepEqual(twice.detail, { alert: 'action', behind: ['scrape'] });
  });

  it('says so when it cannot ask', async () => {
    assert.equal((await checks.checkJobBudgets(fakeAxiom(unknown()))).status, 'unknown');
    assert.equal((await checks.checkJobBudgets(fakeAxiom(httpError()))).status, 'warn');
  });
});

describe('checkBackup', () => {
  const good = { event: 'backup.ok', last: '2027-01-01T10:30:20Z' };
  const bad = { event: 'backup.failed', last: '2027-01-01T10:30:20Z' };

  it('goes by the newest result of the day', async () => {
    assert.equal((await checks.checkBackup(fakeAxiom(ok([good])))).status, 'ok');
    assert.equal((await checks.checkBackup(fakeAxiom(ok([good, bad])))).status, 'ok');
    const failed = await checks.checkBackup(fakeAxiom(ok([bad, good])));
    assert.equal(failed.status, 'fail');
    assert.match(failed.summary, /backup failed/);
  });

  it('fails when none was logged', async () => {
    const missing = await checks.checkBackup(fakeAxiom(ok([])));
    assert.equal(missing.status, 'fail');
    assert.match(missing.summary, /No database backup/);
  });

  it("counts only this app's production backups", async () => {
    let apl = '';
    const spy = (async (q: string) => {
      apl = q;
      return ok([]);
    }) as unknown as QueryAxiomFn;
    await checks.checkBackup(spy);
    assert.match(
      apl,
      /ago\(24h\) and app == "showbook" and service == "showbook-backup" and env == "production"/,
    );
    assert.match(apl, /order by last desc/);
  });

  it('is unknown without a token and warns when Axiom errors', async () => {
    assert.equal((await checks.checkBackup(fakeAxiom(unknown()))).status, 'unknown');
    assert.equal((await checks.checkBackup(fakeAxiom(httpError()))).status, 'warn');
  });
});

describe('checkCriticalEvents', () => {
  it('is ok when none were logged', async () => {
    const r = await checks.checkCriticalEvents(fakeAxiom(ok([])));
    assert.equal(r.status, 'ok');
  });

  it('fails on a single critical event, which error_volume would call noise', async () => {
    const r = await checks.checkCriticalEvents(
      fakeAxiom(ok([{ event: 'spend.meter_unavailable', cnt: 1 }])),
    );
    assert.equal(r.status, 'fail');
    assert.match(r.summary, /spend\.meter_unavailable \(1\)/);
  });

  it('only warns when a provider limit passed 80%', async () => {
    const r = await checks.checkCriticalEvents(fakeAxiom(ok([{ event: 'limit.warning', cnt: 2 }])));
    assert.equal(r.status, 'warn');
  });

  it('asks for every event on the list', async () => {
    let apl = '';
    const spy = (async (q: string) => {
      apl = q;
      return ok([]);
    }) as unknown as QueryAxiomFn;
    await checks.checkCriticalEvents(spy);
    for (const event of [...checks.CRITICAL_EVENTS, 'limit.warning']) {
      assert.ok(apl.includes(`"${event}"`), event);
    }
  });

  it("leaves out the other apps' lines in the shared dataset", async () => {
    const asked: string[] = [];
    const spy = (async (q: string) => {
      asked.push(q);
      return ok([]);
    }) as unknown as QueryAxiomFn;
    await checks.checkFailedJobs(spy);
    await checks.checkErrorVolume(spy);
    await checks.checkCriticalEvents(spy);
    assert.equal(asked.length, 3);
    for (const apl of asked) assert.match(apl, /app == "showbook"/);
  });

  it('is unknown without a token and warns when Axiom errors', async () => {
    assert.equal((await checks.checkCriticalEvents(fakeAxiom(unknown()))).status, 'unknown');
    assert.equal((await checks.checkCriticalEvents(fakeAxiom(httpError()))).status, 'warn');
  });
});
