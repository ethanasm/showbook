// What a push to main skips decides what gets deployed untested, so the
// decision in ci-reuse-pr-result.sh is pinned here, against a throwaway git
// repo and a stand-in `gh`.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const SCRIPTS = import.meta.dirname;
const root = mkdtempSync(path.join(tmpdir(), 'ci-reuse-'));
after(() => rmSync(root, { recursive: true, force: true }));

const PASSED = { conclusion: 'success', event: 'pull_request', path: '.github/workflows/ci.yml' };
let repo;
let git;
let n = 0;

beforeEach(() => {
  repo = path.join(root, `repo-${n++}`);
  mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  for (const f of ['ci-reuse-pr-result.sh', 'ci-mobile-changed.sh']) {
    cpSync(path.join(SCRIPTS, f), path.join(repo, 'scripts', f));
  }
  git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'user.name', 'ci');
  git('config', 'commit.gpgsign', 'false');
  // The script fetches the base from origin; here origin is the repo itself.
  git('remote', 'add', 'origin', repo);
  commit('apps/web/a.ts', '1');
});

function commit(file, text) {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
  git('add', '-A');
  git('commit', '-qm', file);
  return git('rev-parse', 'HEAD');
}

/** `artifacts`: name -> workflow_run list; `runs`: id -> run; `green`: main's last green sha. */
function decide({ artifacts = {}, runs = {}, green = '', fail = false }) {
  const bin = path.join(repo, '.git', 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'fixture.json'), JSON.stringify({ artifacts, runs, green, fail }));
  // Answers with JSON piped through the real jq, so the filters are tested too.
  writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
const f = require('./fixture.json');
if (f.fail) process.exit(1);
const url = process.argv[3];
const filter = process.argv[process.argv.indexOf('--jq') + 1];
const artifact = url.match(/artifacts\\?name=([^&]+)/)?.[1];
const run = url.match(/runs\\/(\\d+)$/)?.[1];
const body = artifact ? { artifacts: f.artifacts[artifact] ?? [] }
  : run ? f.runs[run]
  : { workflow_runs: f.green ? [{ head_sha: f.green }] : [] };
process.stdout.write(execFileSync('jq', ['-r', filter], { input: JSON.stringify(body) }));
`, { mode: 0o755 });
  const out = execFileSync('scripts/ci-reuse-pr-result.sh', {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r' },
  });
  return Object.fromEntries(out.trim().split('\n').map((l) => l.split('=')));
}

const upload = (id, over = {}) => ({
  expired: false,
  workflow_run: { id, repository_id: 1, head_repository_id: 1 },
  ...over,
});
const tree = () => git('rev-parse', 'HEAD^{tree}');

test('skips everything when a passed PR run tested this tree, mobile included', () => {
  const t = tree();
  assert.deepEqual(
    decide({
      artifacts: { [`tested-tree-${t}`]: [upload(7)], [`tested-tree-mobile-${t}`]: [upload(7)] },
      runs: { 7: PASSED },
    }),
    { tests: 'false', mobile: 'false' },
  );
});

test('runs everything when no PR run tested this tree', () => {
  assert.deepEqual(decide({}), { tests: 'true', mobile: 'true' });
});

test('runs everything when GitHub cannot be asked', () => {
  assert.deepEqual(decide({ fail: true }), { tests: 'true', mobile: 'true' });
});

for (const [why, artifact, run] of [
  ['failed', {}, { ...PASSED, conclusion: 'failure' }],
  ['is still running', {}, { ...PASSED, conclusion: null }],
  ['was a push', {}, { ...PASSED, event: 'push' }],
  ['was another workflow', {}, { ...PASSED, path: '.github/workflows/other.yml' }],
  ['came from a fork', { workflow_run: { id: 7, repository_id: 1, head_repository_id: 2 } }, PASSED],
  ['has expired', { expired: true }, PASSED],
]) {
  test(`does not reuse a run that ${why}`, () => {
    const name = `tested-tree-${tree()}`;
    assert.equal(decide({ artifacts: { [name]: [upload(7, artifact)] }, runs: { 7: run } }).tests, 'true');
  });
}

test('uses a passed run even if a newer one of the same tree failed', () => {
  const name = `tested-tree-${tree()}`;
  const runs = { 8: { ...PASSED, conclusion: 'failure' }, 7: PASSED };
  assert.equal(decide({ artifacts: { [name]: [upload(8), upload(7)] }, runs }).tests, 'false');
});

test('a web-only PR after a mobile change failed on main still runs the mobile tests', () => {
  const green = git('rev-parse', 'HEAD');
  commit('apps/mobile/x.ts', 'broken');
  commit('apps/web/a.ts', '2');
  const got = decide({
    artifacts: { [`tested-tree-${tree()}`]: [upload(7)] },
    runs: { 7: PASSED },
    green,
  });
  assert.deepEqual(got, { tests: 'false', mobile: 'true' });
});

test('skips the mobile tests when nothing they cover changed since the last green main', () => {
  const green = git('rev-parse', 'HEAD');
  commit('apps/web/a.ts', '2');
  assert.deepEqual(decide({ green }), { tests: 'true', mobile: 'false' });
});
