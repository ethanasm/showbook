/**
 * The metrics lines behind the shared dashboard, without a database. The
 * readings that need Postgres are in app-metrics.integration.test.ts.
 */
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appMetricsEnabled, every, startAppMetrics } from '../app-metrics';
import { gained, loggableQuery, slowestSince } from '../app-metrics/database';
import { _resetReadingWarningForTests, guarded, metricsLog } from '../app-metrics/reading';
import { logSystemStats, parseCgroupMemory } from '../app-metrics/system';
import { SystemWarnings } from '../app-metrics/warnings';

type Line = Record<string, unknown>;
let info: Line[];
let warn: Line[];

beforeEach(() => {
  info = [];
  warn = [];
  _resetReadingWarningForTests();
  mock.method(metricsLog, 'info', (line: Line) => void info.push(line));
  mock.method(metricsLog, 'warn', (line: Line) => void warn.push(line));
});
afterEach(() => {
  mock.restoreAll();
  mock.timers.reset();
});

const MB = 1024 ** 2;

describe('parseCgroupMemory', () => {
  it('leaves out droppable file cache and reads the limit', () => {
    assert.deepEqual(
      parseCgroupMemory('1000\n', 'anon 5\ninactive_file 300\nactive_file 9\n', '2000\n'),
      { usedBytes: 700, limitBytes: 2000 },
    );
  });
  it('has no limit when the container has none', () => {
    assert.deepEqual(parseCgroupMemory('1000', null, 'max\n'), { usedBytes: 1000 });
  });
});

describe('gained', () => {
  it('is the difference, and nothing on the first sample or after a reset', () => {
    assert.equal(gained(undefined, { a: 5 }), undefined);
    assert.deepEqual(gained({ a: 5, b: 1 }, { a: 8, b: 1 }), { a: 3, b: 0 });
    assert.equal(gained({ a: 5, b: 9 }, { a: 8, b: 1 }), undefined);
  });
});

describe('slowestSince', () => {
  const row = (id: string, calls: number, total_ms: number) => ({ id, query: id, calls, total_ms });
  it('ranks by time used since the last look, at most 10', () => {
    const before = new Map([
      ['old', { calls: 100, total_ms: 9000 }],
      ['idle', { calls: 5, total_ms: 500 }],
      ['readded', { calls: 50, total_ms: 800 }],
    ]);
    const now = [row('old', 102, 9010), row('idle', 5, 500), row('readded', 2, 40), row('new', 1, 20)];
    assert.deepEqual(slowestSince(before, now), [
      row('readded', 2, 40),
      row('new', 1, 20),
      row('old', 2, 10),
    ]);
    // Dropped, re-added and past its old call count, but not its old time.
    assert.deepEqual(
      slowestSince(new Map([['q', { calls: 5, total_ms: 900 }]]), [row('q', 6, 50)]),
      [row('q', 6, 50)],
    );
    const many = Array.from({ length: 30 }, (_, i) => row(`q${i}`, 1, i));
    assert.equal(slowestSince(new Map(), many).length, 10);
  });
});

describe('loggableQuery', () => {
  it('blanks quoted text, even cut off, and keeps 300 characters', () => {
    assert.equal(
      loggableQuery("select *\n  from users where email = 'a''b@x.com' and n = $1"),
      "select * from users where email = '?'",
    );
    assert.equal(loggableQuery("select E'it\\'s bob@x.com', $1"), "select E'?'");
    assert.equal(loggableQuery('select $1, $$bob@x.com$$'), "select $1, '?'");
    assert.equal(loggableQuery('select $1, $tag1$bob@x.com$tag1$'), "select $1, '?'");
    assert.equal(loggableQuery("select 'secret that was cut"), "select '?'");
    assert.equal(loggableQuery('x'.repeat(900)).length, 300);
  });
});

describe('SystemWarnings', () => {
  const day1 = new Date('2026-12-29T10:00:00Z');
  const day2 = new Date('2026-12-30T00:01:00Z');

  it('needs the samples in a row, then warns once a day', () => {
    const warnings = new SystemWarnings();
    const sample = (used: number, now = day1) =>
      warnings.check('container_memory', { used, limit: 1000, overPct: 90, samplesInARow: 3 }, now);
    [950, 950, 100, 950, 950].forEach((n) => sample(n));
    assert.equal(warn.length, 0);
    sample(950);
    sample(950);
    assert.deepEqual(warn, [
      { event: 'system.warning', kind: 'container_memory', used_pct: 95, limit: 90 },
    ]);
    sample(950, day2);
    assert.equal(warn.length, 2);
  });

  it('does not warn at exactly the limit', () => {
    new SystemWarnings().check('db_connections', { used: 80, limit: 100, overPct: 80 }, day1);
    assert.equal(warn.length, 0);
  });
});

describe('guarded', () => {
  it('turns a failure into undefined, with one warning an hour', async () => {
    const fail = () => Promise.reject(new Error('no'));
    assert.equal(await guarded('a', fail), undefined);
    assert.equal(await guarded('b', fail), undefined);
    assert.equal(await guarded('c', async () => 3), 3);
    assert.equal(warn.length, 1);
    assert.equal(warn[0]!.event, 'metrics.failed');
    assert.equal(warn[0]!.reading, 'a');
  });

  it('gives up on a reading that never answers', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const result = guarded('stuck', () => new Promise(() => {}));
    mock.timers.tick(10_000);
    assert.equal(await result, undefined);
    assert.equal(warn[0]!.reading, 'stuck');
  });
});

describe('logSystemStats', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'metrics-'));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('reports the container and the machine, and warns when memory stays high', async () => {
    await mkdir(path.join(root, 'sys/fs/cgroup'), { recursive: true });
    await mkdir(path.join(root, 'proc'));
    await writeFile(path.join(root, 'sys/fs/cgroup/memory.current'), `${2000 * MB}\n`);
    await writeFile(path.join(root, 'sys/fs/cgroup/memory.stat'), `inactive_file ${50 * MB}\n`);
    await writeFile(path.join(root, 'sys/fs/cgroup/memory.max'), `${2048 * MB}\n`);
    await writeFile(
      path.join(root, 'proc/meminfo'),
      'MemTotal:        4096000 kB\nMemFree:  1 kB\nMemAvailable:    1024000 kB\n',
    );
    const warnings = new SystemWarnings();
    for (let i = 0; i < 3; i++) await logSystemStats(warnings, root);

    const line = info[0]!;
    assert.equal(line.event, 'system.stats');
    assert.equal(line.process, 'showbook-web');
    assert.equal(line.container_mb, 1950);
    assert.equal(line.container_limit_mb, 2048);
    assert.equal(line.host_total_mb, 4000);
    assert.equal(line.host_used_mb, 3000);
    for (const key of ['process_mb', 'heap_mb', 'load_1m', 'cpus', 'disk_total_gb', 'disk_free_gb']) {
      assert.ok(Number.isFinite(line[key]), key);
    }
    assert.deepEqual(
      warn.map((w) => w.kind),
      ['container_memory'],
    );
  });

  it('still logs when the process memory cannot be read', async () => {
    mock.method(process, 'memoryUsage', () => {
      throw new Error('EMFILE');
    });
    await logSystemStats(new SystemWarnings(), root);
    assert.equal(info[0]!.event, 'system.stats');
    assert.ok(!('process_mb' in info[0]!));
  });

  it('leaves out what the machine does not have, without a warning', async () => {
    await logSystemStats(new SystemWarnings(), root);
    assert.ok(!('container_mb' in info[0]!));
    assert.ok(!('host_total_mb' in info[0]!));
    assert.equal(warn.length, 0);
  });
});

describe('timers', () => {
  it('runs only in production with Axiom set up', () => {
    const on = { NODE_ENV: 'production', AXIOM_TOKEN: 't', AXIOM_DATASET: 'd' } as const;
    assert.equal(appMetricsEnabled(on), true);
    assert.equal(appMetricsEnabled({ ...on, NODE_ENV: 'test' }), false);
    assert.equal(appMetricsEnabled({ NODE_ENV: 'production' }), false);
    startAppMetrics({ NODE_ENV: 'test' })();
    assert.equal(info.length, 0);
  });

  it('survives a round that throws, and runs the next one', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    let runs = 0;
    const stop = every(1000, async () => {
      runs += 1;
      throw new Error('no');
    });
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(1000);
    assert.equal(runs, 2);
    assert.equal(warn[0]!.event, 'metrics.failed');
    stop();
  });

  it('skips a turn while the last one runs, and stops', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    let runs = 0;
    let finish = () => {};
    const stop = every(1000, () => {
      runs += 1;
      return new Promise((resolve) => (finish = resolve));
    });
    mock.timers.tick(3000);
    assert.equal(runs, 1);
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(1000);
    assert.equal(runs, 2);
    stop();
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(5000);
    assert.equal(runs, 2);
  });
});
