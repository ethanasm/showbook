// Turns the progress reporter's per-shard timing files into the shard
// planner's cost estimates. Pure + dependency-free, like e2e-shard-plan.mjs.

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/**
 * `runs` is one entry per CI run: an array of that run's shard timing files
 * (`{ workers, wallMs, files: { "<project>|<file>": { tests, durationMs, skipped } } }`).
 * `current` is the existing shard-timings.json, whose splitDepth and
 * alwaysIncludeProjects carry over.
 *
 * Costs are kept per project: many specs skip or run far faster in one
 * project, so a per-file average misprices both halves.
 */
export function estimateTimings(runs, current) {
  const pinned = new Set(current.alwaysIncludeProjects ?? ['setup']);
  const samples = new Map(); // file -> project -> per-run seconds-per-test
  const ran = new Set(); // "<project>|<file>" keys with at least one test that wasn't skipped
  const overheads = [];
  for (const shards of runs) {
    const runTotals = new Map(); // "<project>|<file>" -> { tests, seconds } for this run
    for (const { workers, wallMs, files } of shards) {
      let explained = 0;
      for (const [key, v] of Object.entries(files)) {
        if (pinned.has(key.slice(0, key.indexOf('|'))) || v.tests === 0) continue; // runs in every shard: overhead
        const seconds = v.durationMs / 1000 / workers;
        explained += seconds;
        const total = runTotals.get(key) ?? { tests: 0, seconds: 0 };
        total.tests += v.tests;
        total.seconds += seconds;
        runTotals.set(key, total);
        if ((v.skipped ?? 0) < v.tests) ran.add(key);
      }
      overheads.push(Math.max(wallMs / 1000 - explained, 0));
    }
    for (const [key, total] of runTotals) {
      const project = key.slice(0, key.indexOf('|'));
      const file = key.slice(key.indexOf('|') + 1);
      if (!samples.has(file)) samples.set(file, new Map());
      const byProject = samples.get(file);
      if (!byProject.has(project)) byProject.set(project, []);
      byProject.get(project).push(total.seconds / total.tests);
    }
  }

  const files = {};
  const ranCosts = [];
  for (const [file, byProject] of [...samples].sort(([a], [b]) => a.localeCompare(b))) {
    const secondsPerTest = {};
    for (const [project, xs] of [...byProject].sort(([a], [b]) => a.localeCompare(b))) {
      secondsPerTest[project] = Number(median(xs).toFixed(3));
      if (ran.has(`${project}|${file}`)) ranCosts.push(secondsPerTest[project]);
    }
    const splitDepth = current.files?.[file]?.splitDepth;
    files[file] = { secondsPerTest, ...(splitDepth ? { splitDepth } : {}) };
  }
  for (const [file, cfg] of Object.entries(current.files ?? {})) {
    if (!files[file] && cfg.splitDepth) files[file] = cfg;
  }
  return {
    overheadSeconds: Number(median(overheads).toFixed(1)),
    // Specs skipped everywhere cost ~0 and would drag the default down; a
    // file that isn't listed is most likely a new spec that does run.
    defaultSecondsPerTest: ranCosts.length ? Number(median(ranCosts).toFixed(3)) : current.defaultSecondsPerTest,
    alwaysIncludeProjects: current.alwaysIncludeProjects ?? ['setup'],
    files,
  };
}
