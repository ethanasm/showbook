// This script deletes images on the prod host, so what it keeps is pinned
// here, against a stand-in `docker` that records what it was asked to delete.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

const SCRIPT = path.join(import.meta.dirname, 'prune-web-images.sh');
const REPO = 'ghcr.io/ethanasm/showbook-web';
const sha = (c) => c.repeat(40);
let dir;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'prune-images-'));
  writeFileSync(
    path.join(dir, 'docker'),
    `#!/usr/bin/env bash
if [ "$1" = images ]; then
  [ "$2" = "${REPO}" ] || exit 9
  [ -z "\${LIST_FAILS:-}" ] || exit 1
  cat "${dir}/tags"
elif [ "$1" = rmi ]; then
  echo "$2" >> "${dir}/deleted"
  [ "$2" != "\${IN_USE:-}" ]
else
  exit 9
fi
`,
    { mode: 0o755 },
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (tags, args, env = {}) => {
  writeFileSync(path.join(dir, 'tags'), tags.map((t) => `${t}\n`).join(''));
  const { status } = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ...env },
  });
  const file = path.join(dir, 'deleted');
  const deleted = existsSync(file)
    ? readFileSync(file, 'utf8').trim().split('\n').map((t) => t.replace(`${REPO}:`, ''))
    : [];
  return { status, deleted };
};

test('keeps the deployed image and the newest others', () => {
  const tags = [sha('a'), sha('b'), sha('c'), sha('d')];
  assert.deepEqual(run(tags, ['3', sha('a')]), { status: 0, deleted: [sha('d')] });
});

test('keeps the deployed image when it is the oldest', () => {
  const tags = [sha('a'), sha('b'), sha('c')];
  assert.deepEqual(run(tags, ['1', sha('c')]), { status: 0, deleted: [sha('a'), sha('b')] });
});

test('leaves tags that are not a full commit SHA alone', () => {
  const tags = ['latest', 'rollback', '<none>', 'abc123', sha('a'), sha('b')];
  assert.deepEqual(run(tags, ['1', sha('a')]), { status: 0, deleted: [sha('b')] });
});

test('does nothing when there are few enough images', () => {
  assert.deepEqual(run([sha('a'), sha('b')], ['3', sha('a')]), { status: 0, deleted: [] });
  assert.deepEqual(run([], ['3', sha('a')]), { status: 0, deleted: [] });
});

test('goes on after an image it cannot delete, then reports it', () => {
  const tags = [sha('a'), sha('b'), sha('c')];
  const env = { IN_USE: `${REPO}:${sha('b')}` };
  assert.deepEqual(run(tags, ['1', sha('a')], env), { status: 1, deleted: [sha('b'), sha('c')] });
});

test('deletes nothing when the list fails or an argument is wrong', () => {
  const tags = [sha('a'), sha('b')];
  const bad = [
    [['1', sha('a')], { LIST_FAILS: '1' }],
    [['0', sha('a')]],
    [['ten', sha('a')]],
    [['', sha('a')]],
    [['1', '']],
    [['1', 'main']],
  ];
  for (const [args, env] of bad) {
    const { status, deleted } = run(tags, args, env);
    assert.notEqual(status, 0, args.join(' '));
    assert.deepEqual(deleted, []);
  }
});
