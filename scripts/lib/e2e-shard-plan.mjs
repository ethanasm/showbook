// Time-based sharding for the web Playwright suite.
//
// Playwright's own `--shard` splits by test count, in config order, and
// keeps each test group whole. Our tests vary a lot in cost (a resize-sweep
// test is ~4x a responsive-audit test), so count-balanced shards came out
// up to 2x apart in wall time. This module packs the suite into shards by
// estimated seconds instead, and emits one `--test-list` file per shard.
//
// Units of work:
//   - a whole spec file per project, by default (keeps serial / default-mode
//     files together in one worker, exactly like Playwright's own grouping);
//   - for files marked `splitDepth: n` in the timings file (parallel-mode
//     files whose describes at that depth are the real groups), one unit per
//     describe prefix of that depth.
//
// splitDepth must sit exactly on the describes Playwright treats as
// indivisible groups (the `mode: 'default'` route describes in the audit
// specs). The list JSON doesn't expose modes, so the planner can't check
// this: nesting a serial or default-mode describe deeper than splitDepth
// would split it across shards.
//
// Pure + dependency-free so it unit-tests under plain `node --test`.

const DELIM = ' › ';

/**
 * Flatten Playwright's `--list --reporter=json` output into
 * `{ project, file, path }` records, where `path` is the describe titles
 * followed by the test title.
 */
export function collectTests(listJson) {
  const out = [];
  const walk = (suite, file, describes) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        out.push({ project: t.projectName, file, path: [...describes, spec.title] });
      }
    }
    for (const child of suite.suites ?? []) {
      // Anonymous describes have no title, and Playwright's titlePath()
      // (which --test-list matches against) leaves them out too.
      walk(child, file, child.title ? [...describes, child.title] : describes);
    }
  };
  for (const fileSuite of listJson.suites ?? []) {
    walk(fileSuite, fileSuite.file, []);
  }
  return out;
}

/**
 * A file's `secondsPerTest` is either one number for every project or a
 * `{ project: seconds }` map. A project missing from the map gets the default.
 */
function costPerTest(timings, project, file) {
  const cost = timings.files?.[file]?.secondsPerTest;
  return (typeof cost === 'object' && cost !== null ? cost[project] : cost) ?? timings.defaultSecondsPerTest;
}

function isPrefix(prefix, path) {
  return prefix.length <= path.length && prefix.every((t, i) => t === path[i]);
}

/**
 * Group tests into disjoint units. Each test proposes a candidate prefix
 * (its file for unsplit files, its first `splitDepth` describes otherwise),
 * then joins the shortest candidate in its file that covers it. That keeps
 * units disjoint even when describes nest unevenly: a `--test-list` line
 * selects every test under its prefix, so overlapping units would run
 * tests twice.
 */
export function buildUnits(tests, timings) {
  const byFile = new Map();
  for (const t of tests) {
    const key = `${t.project}\u0000${t.file}`;
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key).push(t);
  }
  const units = [];
  for (const group of byFile.values()) {
    const { project, file } = group[0];
    const fileCfg = timings.files?.[file] ?? {};
    const perTest = costPerTest(timings, project, file);
    const depth = fileCfg.splitDepth ?? 0;
    const candidateOf = (t) => {
      if (depth === 0) return [];
      const describes = t.path.slice(0, -1);
      // A top-level test in a split file is its own unit; an empty prefix
      // would swallow the whole file.
      return describes.length === 0 ? [t.path[0]] : describes.slice(0, depth);
    };
    const candidates = [...new Map(group.map((t) => {
      const c = candidateOf(t);
      return [c.join(DELIM), c];
    })).values()].sort((a, b) => a.length - b.length);
    const byPrefix = new Map();
    for (const t of group) {
      const prefix = candidates.find((c) => isPrefix(c, t.path));
      const k = prefix.join(DELIM);
      if (!byPrefix.has(k)) byPrefix.set(k, { project, file, prefix, tests: 0, seconds: 0 });
      const u = byPrefix.get(k);
      u.tests += 1;
      u.seconds += perTest;
    }
    units.push(...byPrefix.values());
  }
  return units;
}

export function unitLine(u) {
  return [`[${u.project}]`, u.file, ...u.prefix].join(DELIM);
}

/**
 * Longest-processing-time packing: biggest unit first, onto the currently
 * lightest shard. Deterministic (ties break on the unit's line, then the
 * lower shard index) so every matrix job computes the same plan.
 */
export function planShards(tests, timings, shardCount) {
  const always = new Set(timings.alwaysIncludeProjects ?? []);
  // Titles only appear in --test-list lines for split files; file names
  // appear for every unit. Playwright splits lines on "›" and trims each
  // token, so either would make a line select nothing.
  for (const t of tests) {
    const split = (timings.files?.[t.file]?.splitDepth ?? 0) > 0;
    const bad = (x) => x.includes('›') || x !== x.trim();
    if (bad(t.file) || (split && t.path.some(bad))) {
      throw new Error(`Title can't go in a --test-list line ("›" or edge whitespace): ${t.file} ${t.path.join(' / ')}`);
    }
  }
  const pinned = buildUnits(tests.filter((t) => always.has(t.project)), timings);
  const units = buildUnits(tests.filter((t) => !always.has(t.project)), timings)
    .sort((a, b) => b.seconds - a.seconds || unitLine(a).localeCompare(unitLine(b)));
  const shards = Array.from({ length: shardCount }, () => ({
    units: [...pinned],
    tests: 0,
    seconds: timings.overheadSeconds ?? 0,
  }));
  for (const u of units) {
    let best = 0;
    for (let i = 1; i < shards.length; i++) {
      if (shards[i].seconds < shards[best].seconds) best = i;
    }
    shards[best].units.push(u);
    shards[best].tests += u.tests;
    shards[best].seconds += u.seconds;
  }
  return shards.map((s) => ({ ...s, lines: s.units.map(unitLine).sort() }));
}

/** Parse a --test-list line the way Playwright's loadTestList does. */
export function parseTestListLine(line) {
  const delimiter = line.includes('›') ? '›' : '>';
  const tokens = line.split(delimiter).map((t) => t.trim());
  let project;
  if (tokens[0].startsWith('[') && tokens[0].endsWith(']')) {
    project = tokens.shift().slice(1, -1);
  }
  return { project, file: tokens[0], prefix: tokens.slice(1) };
}

/**
 * Check the plan the way Playwright will read it: every non-pinned test is
 * selected by exactly one line across all shards. Returns problems found.
 * CI also re-lists each shard through Playwright's own filter, which is
 * the real check; this one catches planner bugs before that.
 */
export function verifyPlan(tests, plan, timings) {
  const always = new Set(timings.alwaysIncludeProjects ?? []);
  const parsed = plan.map((s) => s.lines.map(parseTestListLine));
  const problems = [];
  for (const t of tests) {
    if (always.has(t.project)) continue;
    let hits = 0;
    for (const lines of parsed) {
      for (const l of lines) {
        if ((l.project === undefined || l.project === t.project) && l.file === t.file && isPrefix(l.prefix, t.path)) hits += 1;
      }
    }
    if (hits !== 1) problems.push(`${hits}x [${t.project}] ${t.file} ${t.path.join(DELIM)}`);
  }
  return problems;
}
