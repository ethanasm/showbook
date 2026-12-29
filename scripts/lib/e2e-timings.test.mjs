// Run with: node --test scripts/lib/e2e-timings.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateTimings } from './e2e-timings.mjs';

const f = (tests, seconds, skipped = 0) => ({ tests, durationMs: seconds * 1000, skipped });
const shard = (wall, files) => ({ workers: 2, wallMs: wall * 1000, files });
const current = {
  alwaysIncludeProjects: ['setup'],
  files: {
    'audit.spec.ts': { secondsPerTest: 9, splitDepth: 2 },
    'gone.spec.ts': { secondsPerTest: 9 },
    'gone-split.spec.ts': { secondsPerTest: 9, splitDepth: 1 },
  },
};

test('keeps one cost per project, not a blended per-file average', () => {
  const out = estimateTimings([[shard(20, { 'desk|a.spec.ts': f(2, 8), 'mob|a.spec.ts': f(2, 0.4, 2) })]], current);
  assert.deepEqual(out.files['a.spec.ts'].secondsPerTest, { desk: 2, mob: 0.1 });
  assert.equal(out.defaultSecondsPerTest, 2, 'all-skipped entries stay out of the default');
});

test('sums a split file across the shards of a run, then takes the median across runs', () => {
  const run = (x, y) => [shard(10, { 'desk|audit.spec.ts': f(1, x) }), shard(10, { 'desk|audit.spec.ts': f(3, y) })];
  // per run: (2+6)/2/4 = 1, (4+12)/2/4 = 2, (20+60)/2/4 = 10
  const out = estimateTimings([run(2, 6), run(20, 60), run(4, 12)], current);
  assert.deepEqual(out.files['audit.spec.ts'], { secondsPerTest: { desk: 2 }, splitDepth: 2 });
});

test('setup counts as overhead, and only split settings survive for files not seen', () => {
  const out = estimateTimings([[shard(15, { 'setup|global.setup.ts': f(1, 4), 'desk|a.spec.ts': f(1, 10) })]], current);
  assert.equal(out.overheadSeconds, 10);
  assert.deepEqual(Object.keys(out.files).sort(), ['a.spec.ts', 'audit.spec.ts', 'gone-split.spec.ts']);
  assert.deepEqual(out.files['gone-split.spec.ts'], current.files['gone-split.spec.ts']);
});

test('a run with no executed specs keeps the current default instead of writing 0', () => {
  const out = estimateTimings([[shard(5, { 'setup|global.setup.ts': f(1, 4) })]], { ...current, defaultSecondsPerTest: 0.6 });
  assert.equal(out.defaultSecondsPerTest, 0.6);
});
