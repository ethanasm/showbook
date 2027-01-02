// A wrong `false` here lets a native change merge without ever launching on an
// iPhone, so the decision is pinned, against a throwaway git repo with stand-ins
// for pnpm and the fingerprint (which needs real installed packages).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';

const SCRIPT = 'ci-ios-native-changed.sh';
const root = mkdtempSync(path.join(tmpdir(), 'ci-ios-'));
after(() => rmSync(root, { recursive: true, force: true }));

let repo;
let base;
let n = 0;
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

function commit(files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  }
  git('add', '-A');
  git('commit', '-qm', 'change');
  return git('rev-parse', 'HEAD');
}

beforeEach(() => {
  repo = path.join(root, `repo-${n++}`);
  mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  cpSync(path.join(import.meta.dirname, SCRIPT), path.join(repo, 'scripts', SCRIPT));
  git('init', '-q');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'user.name', 'ci');
  git('config', 'commit.gpgsign', 'false');
  base = commit({
    // Stands in for the real one: the "native code" is one file.
    'scripts/ci-ios-fingerprint.cjs':
      "console.log(require('fs').readFileSync(process.argv[2] + '/native.txt', 'utf8').trim());",
    'apps/mobile/native.txt': 'v1',
    'apps/mobile/lib/a.ts': '1',
    'package.json': '{}',
    'pnpm-lock.yaml': 'packages:',
  });
});

function decide(from = base, { install = 0, jobs = false } = {}) {
  const bin = path.join(root, `bin-${n}`);
  mkdirSync(bin, { recursive: true });
  // The real pnpm prints to stdout, which must not reach the answer.
  writeFileSync(path.join(bin, 'pnpm'), `#!/bin/sh\necho "Done"\nexit ${install}\n`, { mode: 0o755 });
  const out = execFileSync('bash', [`scripts/${SCRIPT}`, from, ...(jobs ? ['--jobs'] : [])], {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  });
  assert.equal(git('worktree', 'list').split('\n').length, 1, 'the base worktree is removed');
  return out.trim();
}

test('JavaScript and dependency edits with the same fingerprint skip the check', () => {
  commit({ 'apps/mobile/lib/a.ts': '2', 'package.json': '{"a":1}', 'pnpm-lock.yaml': 'x' });
  assert.equal(decide(), 'false');
});

test('a different fingerprint runs it', () => {
  commit({ 'apps/mobile/native.txt': 'v2' });
  assert.equal(decide(), 'true');
});

// Shaped like pnpm-lock.yaml: a `packages` key per version, then `snapshots`.
const lock = (tool, lib) => `packages:

  '@expo/prebuild-config@${tool}':
    resolution: {integrity: x}

  ua-parser-js@${lib}:
    resolution: {integrity: x}
`;

test('a new version of an iOS build tool runs it, one of another package does not', () => {
  const before = commit({ 'pnpm-lock.yaml': lock('58.0.21', '1.0.41') });
  const lib = commit({ 'pnpm-lock.yaml': lock('58.0.21', '1.0.42') });
  assert.equal(decide(before), 'false');
  commit({ 'pnpm-lock.yaml': lock('58.0.22', '1.0.42') });
  assert.equal(decide(lib), 'true');
});

for (const file of [
  'patches/some-package.patch',
  'apps/mobile/modules/sdk/ios/Sdk.swift',
  'apps/mobile/eas.json',
  'apps/mobile/e2e/ios-smoke/launch.yaml',
  '.github/workflows/mobile-ios.yml',
  'scripts/ci-ios-fingerprint.cjs',
]) {
  test(`a change to ${file} runs it`, () => {
    commit({ [file]: '// changed' });
    assert.equal(decide(), 'true');
  });
}

test('it runs when the comparison is impossible', () => {
  assert.equal(decide(''), 'true');
  assert.equal(decide('0'.repeat(40)), 'true');
  assert.equal(decide(base, { install: 1 }), 'true');
});

test('it runs when the fingerprint fails', () => {
  git('rm', '-q', 'apps/mobile/native.txt');
  git('commit', '-qm', 'break');
  assert.equal(decide(), 'true');
});

const smoke = 'apps/mobile/e2e/ios-smoke/launch.yaml';
const journey = 'apps/mobile/e2e/ios-journey/1-save.yaml';
const preview = 'apps/mobile/native-preview/screen.tsx';
const both = 'launch=true\njourney=true';
const jobs = (from = base, install = 0) => decide(from, { jobs: true, install });

test('a real-server flow and widget preview change only need the journey build', () => {
  commit({ [journey]: 'save', [preview]: 'widget', 'apps/mobile/lib/a.ts': '2' });
  assert.equal(jobs(), 'launch=false\njourney=true');
  assert.equal(decide(), 'true');
});

test('a preview edit alone runs the journey, a plain JavaScript edit runs neither', () => {
  const js = commit({ 'apps/mobile/lib/a.ts': '2' });
  assert.equal(jobs(), 'launch=false\njourney=false');
  commit({ [preview]: 'widget' });
  assert.equal(jobs(js), 'launch=false\njourney=true');
});

test('a launch flow runs both launch OS versions without rebuilding the journey', () => {
  commit({ [smoke]: 'launch' });
  assert.equal(jobs(), 'launch=true\njourney=false');
  commit({ [journey]: 'save' });
  assert.equal(jobs(), both);
});

test('moving a flow between suites covers the removal as well as the addition', () => {
  const before = commit({ [smoke]: 'same' });
  git('rm', '-q', smoke);
  commit({ [journey]: 'same' });
  assert.equal(jobs(before), both);
});

for (const [file, value] of Object.entries({
  'apps/mobile/native.txt': 'v2',
  'apps/mobile/modules/sdk/ios/Sdk.swift': 'native',
  'pnpm-lock.yaml': lock('58.0.22', '1.0.42'),
  '.github/workflows/mobile-ios.yml': 'changed',
})) {
  test(`a journey edit cannot hide a shared change in ${file}`, () => {
    commit({ [journey]: 'save', [file]: value });
    assert.equal(jobs(), both);
  });
}

test('an uncertain comparison never suppresses a Mac job', () => {
  commit({ [journey]: 'save' });
  assert.equal(jobs(''), both);
  assert.equal(jobs(base, 1), both);
  assert.equal(jobs('0'.repeat(40)), both);
  commit({ 'apps/mobile/native.txt': '' });
  assert.equal(jobs(), both);
});

test('a missing lockfile cannot suppress a build', () => {
  git('rm', '-q', 'pnpm-lock.yaml');
  commit({ [preview]: 'widget' });
  assert.equal(jobs(), both);
});

test('a changed native fingerprint takes priority over a launch-only edit', () => {
  commit({ [smoke]: 'launch', 'apps/mobile/native.txt': 'v2' });
  assert.equal(jobs(), both);
});
