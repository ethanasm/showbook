/**
 * The metrics readings against real Postgres. Other suites share this
 * database, so counts are compared before and after rather than exactly.
 */
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { eq, pgClient, userActivityDays, userPerformerFollows, performers, users, userSubscriptions } from '@showbook/db';
import { DatabaseMetrics } from '../app-metrics/database';
import { startAppMetrics } from '../app-metrics';
import { guarded, metricsLog, query, _resetReadingWarningForTests } from '../app-metrics/reading';
import { logFeatureUsage, logUserStats } from '../app-metrics/usage';
import { SystemWarnings } from '../app-metrics/warnings';
import { _resetUserActivityForTests } from '../user-activity';
import { DEMO_USER_ID } from '@showbook/shared';
import { callerFor, cleanupByPrefix, createTestUser, db, fakeUuid } from './_test-helpers';

const PREFIX = 'ae730001';
const USER = `${PREFIX}-user`;
const IDLE = `${PREFIX}-idle`;
const ARTIST = fakeUuid(PREFIX, 'artist');

type Line = Record<string, unknown>;
let info: Line[] = [];
let warn: Line[] = [];
const last = (event: string) => info.filter((l) => l.event === event).at(-1);
const until = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(done(), 'timed out waiting');
};

/**
 * Runs a before-and-after comparison again when it fails, because another suite
 * may have added or removed a row in between. A wrong count fails every time.
 */
async function comparing(attempt: () => Promise<void>, undo: () => Promise<unknown>) {
  for (let left = 5; ; left--) {
    try {
      return await attempt();
    } catch (err) {
      if (left === 1) throw err;
    } finally {
      await undo();
    }
  }
}

function daysAgo(n: number): string {
  return new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
}

before(async () => {
  mock.method(metricsLog, 'info', (line: Line) => void info.push(line));
  mock.method(metricsLog, 'warn', (line: Line) => void warn.push(line));
  await cleanupByPrefix(PREFIX);
});
beforeEach(() => {
  info = [];
  warn = [];
});
after(async () => {
  mock.restoreAll();
  await cleanupByPrefix(PREFIX);
  await pgClient.end();
});

describe('database metrics', () => {
  it('logs db.stats, with the counts since the last sample from the second line on', async () => {
    const metrics = new DatabaseMetrics(new SystemWarnings());
    await metrics.logStats();
    assert.deepEqual(warn, []);
    const first = last('db.stats')!;
    for (const key of ['ping_ms', 'size_mb', 'connections', 'max_connections']) {
      assert.ok((first[key] as number) > 0, key);
    }
    assert.ok(!('queries' in first) && !('exec_ms' in first) && !('cache_hit_pct' in first));

    for (let i = 0; i < 20; i++) await pgClient.unsafe('SELECT count(*) FROM users');
    await metrics.logStats();
    const second = last('db.stats')!;
    assert.ok((second.queries as number) >= 20);
    assert.ok((second.exec_ms as number) > 0);
  });

  it('stops a statement after 3 seconds', async () => {
    _resetReadingWarningForTests();
    assert.equal(await guarded('slow', () => query('SELECT pg_sleep(8)')), undefined);
    assert.equal((warn[0]!.err as { code: string }).code, '57014');
  });

  it('logs slow queries without values, pg-boss or its own statements', async () => {
    const metrics = new DatabaseMetrics(new SystemWarnings());
    await metrics.logSlowQueries();
    assert.equal(info.length, 0);

    await pgClient.unsafe(`SELECT pg_sleep(0.3), 'ada@example.com' AS who`);
    await pgClient.unsafe(`SELECT pg_sleep(0.3), 1 AS a, 2 AS pgboss`);
    await metrics.logSlowQueries();
    const lines = info.filter((l) => l.event === 'db.slow_query');
    assert.ok(lines.length > 0 && lines.length <= 10);
    const slept = lines.find((l) => String(l.query).includes('pg_sleep'))!;
    assert.equal(slept.query, 'SELECT pg_sleep($1), $2 AS who');
    assert.equal(slept.calls, 1);
    assert.ok((slept.total_ms as number) >= 290);
    assert.equal(slept.avg_ms, slept.total_ms);
    assert.ok(!JSON.stringify(lines).match(/pgboss|showbook_metrics|ada@/));
  });
});

describe('user metrics', () => {
  it('counts new and active users by UTC day, and forgets a deleted one', async () => {
    await comparing(async () => {
      await logUserStats();
      const start = last('users.stats') as Record<string, number>;
      await createTestUser(USER);
      await createTestUser(IDLE);
      await db.insert(userActivityDays).values([
        { userId: USER, day: daysAgo(0) },
        { userId: USER, day: daysAgo(3) },
        { userId: IDLE, day: daysAgo(6) },
        { userId: IDLE, day: daysAgo(40) },
      ]);
      const sub = {
        store: 'stripe' as const,
        sandbox: false,
        productId: 'showbook_monthly',
        periodStartedAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
      };
      await db.insert(userSubscriptions).values([
        { ...sub, userId: USER },
        // Both at once is one paying person, and a test purchase is nobody.
        { ...sub, userId: USER, store: 'app_store', isTrial: true },
        { ...sub, userId: IDLE, isTrial: true },
        { ...sub, userId: IDLE, sandbox: true },
      ]);
      await logUserStats();
      const now = last('users.stats') as Record<string, number>;
      const added = Object.fromEntries(
        Object.keys(start)
          .filter((k) => k !== 'event')
          .map((k) => [k, now[k]! - start[k]!]),
      );
      assert.deepEqual(added, {
        total: 2,
        new_1d: 2,
        new_7d: 2,
        active_1d: 1,
        active_7d: 2,
        active_30d: 2,
        trialing: 1,
        paying: 1,
      });
    }, () => cleanupByPrefix(PREFIX));

    const left = await db.select().from(userActivityDays).where(eq(userActivityDays.userId, USER));
    assert.equal(left.length, 0);
  });

  it('leaves the demo account out of every count', async () => {
    const snapshot = async () => {
      info = [];
      await logUserStats();
      await logFeatureUsage();
      return info;
    };
    const [existing] = await db.select().from(users).where(eq(users.id, DEMO_USER_ID));
    await comparing(async () => {
      const start = await snapshot();
      await createTestUser(DEMO_USER_ID);
      await db
        .insert(performers)
        .values({ id: ARTIST, name: `${PREFIX} Artist` })
        .onConflictDoNothing();
      await db.insert(userPerformerFollows).values({ userId: DEMO_USER_ID, performerId: ARTIST });
      await db
        .insert(userActivityDays)
        .values({ userId: DEMO_USER_ID, day: daysAgo(0) })
        .onConflictDoNothing();
      assert.deepEqual(await snapshot(), start);
    }, async () => {
      if (existing) {
        await db.delete(userPerformerFollows).where(eq(userPerformerFollows.performerId, ARTIST));
      } else {
        await db.delete(users).where(eq(users.id, DEMO_USER_ID));
      }
    });
  });

  it('counts each feature', async () => {
    await comparing(async () => {
      await createTestUser(USER);
      await db.insert(performers).values({ id: ARTIST, name: `${PREFIX} Artist` }).onConflictDoNothing();
      info = [];
      await logFeatureUsage();
      const before = info.find((l) => l.feature === 'artists_followed')!;
      await db.insert(userPerformerFollows).values({ userId: USER, performerId: ARTIST });
      info = [];
      await logFeatureUsage();
      assert.deepEqual(warn, []);
      assert.deepEqual(
        info.map((l) => l.feature),
        ['shows_added', 'media_added', 'artists_followed', 'venues_followed', 'playlists_created', 'email_imports'],
      );
      const now = info.find((l) => l.feature === 'artists_followed')!;
      assert.equal(now.count_1d, (before.count_1d as number) + 1);
      assert.equal(now.users_1d, (before.users_1d as number) + 1);
      assert.equal(now.total, (before.total as number) + 1);
    }, () => cleanupByPrefix(PREFIX));
  });

  it('records the day when a signed-in user calls the API in production', async () => {
    await createTestUser(USER);
    _resetUserActivityForTests();
    const env = process.env as Record<string, string | undefined>;
    const saved = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      await callerFor(USER).account.access();
    } finally {
      env.NODE_ENV = saved;
    }
    const rows = () => db.select().from(userActivityDays).where(eq(userActivityDays.userId, USER));
    let found = await rows();
    for (let i = 0; i < 50 && found.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
      found = await rows();
    }
    assert.deepEqual(found, [{ userId: USER, day: daysAgo(0) }]);
  });
});

describe('startAppMetrics', () => {
  it('logs a full round at startup, once per process', async () => {
    const env = { NODE_ENV: 'production', AXIOM_TOKEN: 't', AXIOM_DATASET: 'd' } as const;
    const stop = startAppMetrics(env);
    assert.equal(startAppMetrics(env), stop);
    await until(() => Boolean(last('db.stats') && last('users.stats') && last('system.stats')));
    await until(() => info.filter((l) => l.event === 'feature.usage').length === 6);
    stop();
    assert.equal(info.filter((l) => l.event === 'system.stats').length, 1);
  });
});
