#!/usr/bin/env node
// Rebuild apps/web/tests/shard-timings.json from recent CI runs.
//
// Takes the latest completed, uncancelled CI run of each of the last N PRs (default 10),
// downloads its `e2e-timings-shard-*` artifacts (written by the progress
// reporter, uploaded by ci.yml), and turns them into the shard planner's
// estimates:
//   - per file and project: test durations / tests / workers, i.e. that
//     file's share of a shard's wall time per test, taken per run and then
//     the median across runs (so one PR with a broken file doesn't skew it);
//   - overheadSeconds: shard wall time not explained by its tests, median
//     across shards.
// The arithmetic lives in scripts/lib/e2e-timings.mjs.
// splitDepth and alwaysIncludeProjects are kept from the current file.
//
// Usage: node scripts/e2e-timings-refresh.mjs [--prs 10] [--repo ethanasm/showbook]
// Needs an authenticated `gh`.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { estimateTimings } from './lib/e2e-timings.mjs';

const { values } = parseArgs({
  options: {
    prs: { type: 'string', default: '10' },
    repo: { type: 'string', default: 'ethanasm/showbook' },
    timings: { type: 'string', default: 'apps/web/tests/shard-timings.json' },
  },
});
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });

const runs = JSON.parse(gh(
  'run', 'list', '-R', values.repo, '--workflow', 'ci.yml', '--event', 'pull_request',
  '--status', 'completed', '--limit', '200', '--json', 'databaseId,headBranch,conclusion',
));
const latestPerBranch = new Map();
// A cancelled run may be missing shards, and with them whole projects' costs.
for (const r of runs) if (r.conclusion !== 'cancelled' && !latestPerBranch.has(r.headBranch)) latestPerBranch.set(r.headBranch, r.databaseId);

const current = JSON.parse(readFileSync(values.timings, 'utf8'));
const shardsByRun = [];
let shardsRead = 0;
for (const run of latestPerBranch.values()) {
  if (shardsByRun.length >= Number(values.prs)) break;
  const dir = mkdtempSync(path.join(tmpdir(), `e2e-timings-${run}-`));
  try {
    gh('run', 'download', String(run), '-R', values.repo, '-p', 'e2e-timings-shard-*', '-D', dir);
  } catch {
    continue; // a draft PR's run (no e2e), or the artifact expired
  }
  const shards = readdirSync(dir)
    .map((sub) => path.join(dir, sub, 'shard-timings.json'))
    .filter((f) => existsSync(f))
    .map((f) => JSON.parse(readFileSync(f, 'utf8')));
  if (shards.length === 0) continue;
  shardsByRun.push(shards);
  shardsRead += shards.length;
}
if (shardsRead === 0) {
  console.error('No e2e-timings-shard-* artifacts found in the picked runs; nothing to refresh.');
  process.exit(1);
}

const next = {
  about:
    'Cost estimates for scripts/e2e-shard-plan.mjs, in seconds of shard wall time per test (CI, 4 workers), per project. ' +
    `Measured from the e2e-timings artifacts of the latest CI run of ${shardsByRun.length} PRs (${shardsRead} shard jobs), ` +
    `refreshed ${new Date().toISOString().slice(0, 10)}. Files not listed use defaultSecondsPerTest. ` +
    'splitDepth marks parallel-mode files whose describes at that depth are the real test groups. ' +
    'Refresh with scripts/e2e-timings-refresh.mjs.',
  ...estimateTimings(shardsByRun, current),
};
writeFileSync(values.timings, `${JSON.stringify(next, null, 2)}\n`);
console.log(`Wrote ${values.timings}: ${Object.keys(next.files).length} files from ${shardsRead} shard jobs.`);
