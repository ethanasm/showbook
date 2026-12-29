// Run with: node --test scripts/lib/e2e-shard-plan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUnits, collectTests, parseTestListLine, planShards, unitLine, verifyPlan } from './e2e-shard-plan.mjs';

const timings = {
  overheadSeconds: 10,
  defaultSecondsPerTest: 1,
  alwaysIncludeProjects: ['setup'],
  files: { 'audit.spec.ts': { secondsPerTest: 0.5, splitDepth: 2 } },
};

const t = (project, file, ...path) => ({ project, file, path });

test('collectTests flattens describes into the title path', () => {
  const json = {
    suites: [{
      file: 'a.spec.ts', title: 'a.spec.ts',
      specs: [{ title: 'top', tests: [{ projectName: 'p' }] }],
      suites: [{ title: 'outer', specs: [{ title: 'inner', tests: [{ projectName: 'p' }, { projectName: 'q' }] }] }],
    }],
  };
  assert.deepEqual(collectTests(json), [
    t('p', 'a.spec.ts', 'top'),
    t('p', 'a.spec.ts', 'outer', 'inner'),
    t('q', 'a.spec.ts', 'outer', 'inner'),
  ]);
});

test('unsplit files are one unit per project', () => {
  const units = buildUnits([t('p', 'a.spec.ts', 'x'), t('p', 'a.spec.ts', 'd', 'y'), t('q', 'a.spec.ts', 'x')], timings);
  assert.deepEqual(units.map(unitLine).sort(), ['[p] › a.spec.ts', '[q] › a.spec.ts']);
});

test('split files group by describe prefix and stay disjoint when nesting is uneven', () => {
  const tests = [
    t('p', 'audit.spec.ts', 'pass', 'home', '390px'),
    t('p', 'audit.spec.ts', 'pass', 'home', '820px'),
    t('p', 'audit.spec.ts', 'pass', 'map', '390px'),
    // shallower test under the same top describe: its candidate ['pass']
    // covers everything, so all of 'pass' must collapse into one unit
    t('p', 'audit.spec.ts', 'zoom', 'a'),
    t('p', 'audit.spec.ts', 'zoom', 'b'),
    t('p', 'audit.spec.ts', 'top-level'),
  ];
  const lines = buildUnits(tests, timings).map(unitLine).sort();
  assert.deepEqual(lines, [
    '[p] › audit.spec.ts › pass › home',
    '[p] › audit.spec.ts › pass › map',
    '[p] › audit.spec.ts › top-level',
    '[p] › audit.spec.ts › zoom',
  ]);
  const merged = buildUnits([...tests, t('p', 'audit.spec.ts', 'pass', 'direct')], timings).map(unitLine).sort();
  assert.ok(merged.includes('[p] › audit.spec.ts › pass'));
  assert.ok(!merged.some((l) => l.includes('pass › home')));
});

test('planShards balances by seconds, pins setup to every shard, and covers each test once', () => {
  const tests = [t('setup', 'global.setup.ts', 'seed')];
  for (let i = 0; i < 6; i++) tests.push(t('p', `f${i}.spec.ts`, 'x'));
  for (let r = 0; r < 8; r++) for (let w = 0; w < 4; w++) tests.push(t('p', 'audit.spec.ts', 'pass', `r${r}`, `${w}`));
  const plan = planShards(tests, timings, 2);
  assert.equal(plan.length, 2);
  for (const s of plan) assert.ok(s.lines.includes('[setup] › global.setup.ts'));
  // 6 files x 1s + 32 audit tests x 0.5s = 22s, split evenly, plus 10s overhead each.
  assert.deepEqual(plan.map((s) => s.seconds), [21, 21]);
  assert.deepEqual(verifyPlan(tests, plan, timings), []);
  assert.deepEqual(planShards(tests, timings, 2), plan, 'deterministic');
});

test('secondsPerTest can differ by project; a project not listed gets the default', () => {
  const perProject = { ...timings, files: { 'a.spec.ts': { secondsPerTest: { desk: 3, mob: 0 } } } };
  const units = buildUnits(['desk', 'mob', 'new'].map((p) => t(p, 'a.spec.ts', 'x')), perProject);
  assert.deepEqual(units.map((u) => u.seconds), [3, 0, 1]);
});

test('verifyPlan flags a test selected twice', () => {
  const tests = [t('p', 'a.spec.ts', 'x')];
  const plan = [{ lines: ['[p] › a.spec.ts'] }, { lines: ['[p] › a.spec.ts › x'] }];
  assert.equal(verifyPlan(tests, plan, timings).length, 1);
});

test('a "›" in a split file\'s title is rejected (it would split the --test-list line)', () => {
  assert.throws(() => planShards([t('p', 'audit.spec.ts', 'a › b', 'x')], timings, 2), /test-list/);
});

test('anonymous describes are left out of the title path, like titlePath()', () => {
  const json = {
    suites: [{
      file: 'audit.spec.ts', title: 'audit.spec.ts',
      suites: [{ title: '', suites: [{ title: 'pass', suites: [{ title: 'home', specs: [{ title: '390px', tests: [{ projectName: 'p' }] }] }] }] }],
    }],
  };
  assert.deepEqual(collectTests(json), [t('p', 'audit.spec.ts', 'pass', 'home', '390px')]);
});

test('edge whitespace is rejected in split files only', () => {
  assert.throws(() => planShards([t('p', 'audit.spec.ts', 'pass ', 'home', 'x')], timings, 2), /test-list/);
  assert.doesNotThrow(() => planShards([t('p', 'a.spec.ts', 'Shows › Detail', 'x ')], timings, 2));
});

test('parseTestListLine trims tokens and strips the project like loadTestList', () => {
  assert.deepEqual(parseTestListLine('[desktop-dark] › audit.spec.ts ›  pass › home '), {
    project: 'desktop-dark', file: 'audit.spec.ts', prefix: ['pass', 'home'],
  });
  assert.deepEqual(parseTestListLine('a.spec.ts > d'), { project: undefined, file: 'a.spec.ts', prefix: ['d'] });
});
