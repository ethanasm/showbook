// This script deletes database dumps on the prod host, so what it keeps is
// pinned here.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';

const SCRIPT = path.join(import.meta.dirname, 'prune-pre-migrate-backups.sh');
let dir;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'prune-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const add = (name, minutesOld) => {
  const file = path.join(dir, name);
  writeFileSync(file, 'x');
  const at = Date.now() / 1000 - minutesOld * 60;
  utimesSync(file, at, at);
};
const run = (...args) => spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8' });

test('keeps the newest dumps by age, not by name', () => {
  add('pre-migrate-aaa.dump', 1);
  add('pre-migrate-zzz.dump', 30);
  add('pre-migrate-mmm.dump', 5);
  assert.equal(run(dir, '2').status, 0);
  assert.deepEqual(readdirSync(dir).sort(), ['pre-migrate-aaa.dump', 'pre-migrate-mmm.dump']);
});

test('leaves every other file alone', () => {
  add('pre-migrate-new.dump', 1);
  add('pre-migrate-old.dump', 9);
  add('showbook-prod-2026-12-28.dump.gz', 99);
  add('manual.dump', 99);
  assert.equal(run(dir, '1').status, 0);
  assert.deepEqual(readdirSync(dir).sort(), [
    'manual.dump',
    'pre-migrate-new.dump',
    'showbook-prod-2026-12-28.dump.gz',
  ]);
});

test('does nothing when there are few enough dumps', () => {
  assert.equal(run(dir, '3').status, 0);
  add('pre-migrate-a.dump', 1);
  assert.equal(run(dir, '3').status, 0);
  assert.deepEqual(readdirSync(dir), ['pre-migrate-a.dump']);
});

test('refuses a bad count without deleting anything', () => {
  add('pre-migrate-a.dump', 1);
  add('pre-migrate-b.dump', 2);
  for (const keep of ['0', '-1', 'ten', '', '1; true']) {
    assert.notEqual(run(dir, keep).status, 0, keep);
  }
  assert.equal(readdirSync(dir).length, 2);
});
