#!/usr/bin/env node
// Write one Playwright `--test-list` file per CI shard, packed by estimated
// time rather than test count. See scripts/lib/e2e-shard-plan.mjs for the
// algorithm and apps/web/tests/shard-timings.json for where the estimates
// come from.
//
// Usage:
//   node scripts/e2e-shard-plan.mjs --list <playwright --list json> \
//     --shards 4 --out-dir <dir> [--timings apps/web/tests/shard-timings.json]
//
// Every matrix job runs this with the same inputs, so they all compute the
// same plan and each picks its own shard-<n>.txt.
//
// Check mode, run after re-listing a shard through Playwright's own
// --test-list filter (the only check that reads lines exactly as the run
// will):
//   node scripts/e2e-shard-plan.mjs --check <list json> --expected <dir>/shard-<n>.count

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { collectTests, planShards, verifyPlan } from './lib/e2e-shard-plan.mjs';

const { values } = parseArgs({
  options: {
    list: { type: 'string' },
    shards: { type: 'string', default: '4' },
    'out-dir': { type: 'string' },
    timings: { type: 'string', default: 'apps/web/tests/shard-timings.json' },
    check: { type: 'string' },
    expected: { type: 'string' },
  },
});

if (values.check) {
  const got = collectTests(JSON.parse(readFileSync(values.check, 'utf8'))).length;
  const want = Number(readFileSync(values.expected, 'utf8').trim());
  if (got !== want) {
    console.error(`Playwright selects ${got} tests from this shard's list; the plan has ${want}. Not running a partial shard.`);
    process.exit(1);
  }
  console.log(`Shard list selects ${got} tests, as planned.`);
  process.exit(0);
}

if (!values.list || !values['out-dir']) {
  console.error('usage: e2e-shard-plan.mjs --list <json> --shards <n> --out-dir <dir>');
  process.exit(2);
}

const timings = JSON.parse(readFileSync(values.timings, 'utf8'));
const tests = collectTests(JSON.parse(readFileSync(values.list, 'utf8')));
const shardCount = Number(values.shards);
const plan = planShards(tests, timings, shardCount);
const always = new Set(timings.alwaysIncludeProjects ?? []);
const pinnedTests = tests.filter((t) => always.has(t.project)).length;

const problems = verifyPlan(tests, plan, timings);
if (problems.length > 0) {
  console.error(`Shard plan doesn't select every test exactly once:\n  ${problems.slice(0, 20).join('\n  ')}`);
  process.exit(1);
}

mkdirSync(values['out-dir'], { recursive: true });
console.log(`E2E shard plan (${tests.length} tests, estimates from ${values.timings}):`);
plan.forEach((s, i) => {
  writeFileSync(path.join(values['out-dir'], `shard-${i + 1}.txt`), `${s.lines.join('\n')}\n`);
  writeFileSync(path.join(values['out-dir'], `shard-${i + 1}.count`), `${s.tests + pinnedTests}\n`);
  console.log(
    `  shard ${i + 1}: ${String(s.tests).padStart(4)} tests, ` +
      `${String(s.units.length).padStart(3)} units, ~${Math.round(s.seconds)}s`,
  );
});
