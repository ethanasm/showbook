#!/usr/bin/env node
// Rebuild apps/web/tests/shard-timings.json from recent CI runs.
//
// Takes the latest completed CI run of each of the last N PRs (default 10),
// downloads its `e2e-timings-shard-*` artifacts (written by the progress
// reporter, uploaded by ci.yml), and turns them into the shard planner's
// estimates:
//   - per file: summed test durations / tests / workers, i.e. that file's
//     share of a shard's wall time per test;
//   - overheadSeconds: shard wall time not explained by its tests, median
//     across shards.
// splitDepth and alwaysIncludeProjects are kept from the current file.
//
// Usage: node scripts/e2e-timings-refresh.mjs [--prs 10] [--repo ethanasm/showbook]
// Needs an authenticated `gh`.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    prs: { type: 'string', default: '10' },
    repo: { type: 'string', default: 'ethanasm/showbook' },
    timings: { type: 'string', default: 'apps/web/tests/shard-timings.json' },
  },
});
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' });
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

const runs = JSON.parse(gh(
  'run', 'list', '-R', values.repo, '--workflow', 'ci.yml', '--event', 'pull_request',
  '--status', 'completed', '--limit', '200', '--json', 'databaseId,headBranch',
));
const latestPerBranch = new Map();
for (const r of runs) if (!latestPerBranch.has(r.headBranch)) latestPerBranch.set(r.headBranch, r.databaseId);
const picked = [...latestPerBranch.values()].slice(0, Number(values.prs));

const perFile = new Map(); // file -> { tests, shareSeconds }
const overheads = [];
let shardsRead = 0;
for (const run of picked) {
  const dir = mkdtempSync(path.join(tmpdir(), `e2e-timings-${run}-`));
  try {
    gh('run', 'download', String(run), '-R', values.repo, '-p', 'e2e-timings-shard-*', '-D', dir);
  } catch {
    continue; // run predates the artifact, or it expired
  }
  for (const sub of readdirSync(dir)) {
    const f = path.join(dir, sub, 'shard-timings.json');
    if (!existsSync(f)) continue;
    const { workers, wallMs, files } = JSON.parse(readFileSync(f, 'utf8'));
    let explained = 0;
    for (const [key, v] of Object.entries(files)) {
      const file = key.slice(key.indexOf('|') + 1);
      if (key.startsWith('setup|')) continue; // setup runs in every shard: overhead
      const share = v.durationMs / 1000 / workers;
      explained += share;
      const agg = perFile.get(file) ?? { tests: 0, shareSeconds: 0 };
      agg.tests += v.tests;
      agg.shareSeconds += share;
      perFile.set(file, agg);
    }
    overheads.push(Math.max(wallMs / 1000 - explained, 0));
    shardsRead += 1;
  }
}
if (shardsRead === 0) {
  console.error('No e2e-timings-shard-* artifacts found in the picked runs; nothing to refresh.');
  process.exit(1);
}

const current = JSON.parse(readFileSync(values.timings, 'utf8'));
const files = {};
for (const [file, agg] of [...perFile].sort(([a], [b]) => a.localeCompare(b))) {
  files[file] = {
    secondsPerTest: Number((agg.shareSeconds / agg.tests).toFixed(3)),
    ...(current.files?.[file]?.splitDepth ? { splitDepth: current.files[file].splitDepth } : {}),
  };
}
for (const [file, cfg] of Object.entries(current.files ?? {})) {
  if (!files[file] && cfg.splitDepth) files[file] = cfg;
}
const next = {
  about:
    'Cost estimates for scripts/e2e-shard-plan.mjs, in seconds of shard wall time per test (CI, 4 workers). ' +
    `Measured from the e2e-timings artifacts of the latest CI run of ${picked.length} PRs (${shardsRead} shard jobs), ` +
    `refreshed ${new Date().toISOString().slice(0, 10)}. Files not listed use defaultSecondsPerTest. ` +
    'splitDepth marks parallel-mode files whose describes at that depth are the real test groups. ' +
    'Refresh with scripts/e2e-timings-refresh.mjs.',
  overheadSeconds: Number(median(overheads).toFixed(1)),
  defaultSecondsPerTest: Number(median(Object.values(files).map((f) => f.secondsPerTest)).toFixed(3)),
  alwaysIncludeProjects: current.alwaysIncludeProjects ?? ['setup'],
  files,
};
writeFileSync(values.timings, `${JSON.stringify(next, null, 2)}\n`);
console.log(`Wrote ${values.timings}: ${Object.keys(files).length} files from ${shardsRead} shard jobs.`);
