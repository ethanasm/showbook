// Run with: node --test scripts/check-migration-journal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journalProblems, roleProblems } from './check-migration-journal.mjs';

const entry = (idx, when, tag) => ({ idx, when, tag });
const none = new Set();

test('a journal in order with matching files has no problems', () => {
  const entries = [entry(0, 100, '0000_a'), entry(1, 200, '0001_b'), entry(3, 300, '0003_c')];
  assert.deepEqual(journalProblems(entries, ['0000_a', '0001_b', '0003_c'], none), []);
});

test('an entry whose "when" is not later than every earlier entry is reported', () => {
  // The case two PRs produce: the second to merge keeps the smaller timestamp.
  const entries = [entry(66, 300, '0066_a'), entry(67, 250, '0067_b'), entry(68, 400, '0068_c')];
  const problems = journalProblems(entries, ['0066_a', '0067_b', '0068_c'], none);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /0067_b \(250\) is not later than 0066_a \(300\)/);
});

test('an equal "when" is reported too: the migrator needs strictly later', () => {
  const entries = [entry(0, 100, '0000_a'), entry(1, 100, '0001_b')];
  assert.equal(journalProblems(entries, ['0000_a', '0001_b'], none).length, 1);
});

test('later entries are compared with the latest seen, not only the previous one', () => {
  const entries = [entry(0, 500, '0000_a'), entry(1, 100, '0001_b'), entry(2, 200, '0002_c')];
  const problems = journalProblems(entries, ['0000_a', '0001_b', '0002_c'], new Set(['0001_b']));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /0002_c \(200\) is not later than 0000_a \(500\)/);
});

test('idx going backwards is reported', () => {
  const entries = [entry(2, 100, '0002_a'), entry(1, 200, '0001_b')];
  assert.match(journalProblems(entries, ['0002_a', '0001_b'], none)[0], /idx does not increase/);
});

test('a journal entry without a file, and a file without an entry, are reported', () => {
  const problems = journalProblems([entry(0, 100, '0000_a')], ['0001_orphan'], none);
  assert.deepEqual(problems, [
    'journal entry 0000_a has no 0000_a.sql',
    '0001_orphan.sql has no journal entry, so it never runs',
  ]);
});

test('the real journal passes', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = new URL('../packages/db/drizzle/', import.meta.url);
  const journal = JSON.parse(readFileSync(new URL('meta/_journal.json', dir), 'utf8'));
  const tags = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4));
  assert.deepEqual(journalProblems(journal.entries, tags), []);
});

test('a role that may be missing has to be checked for', () => {
  const revoke = 'REVOKE ALL ON "feeds" FROM showbook_query;';
  const guarded = `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'showbook_query') THEN ${revoke} END IF; END $$;`;
  assert.equal(roleProblems([{ tag: '0100_a', sql: `SELECT 1;--> statement-breakpoint\n${revoke}` }]).length, 1);
  // A check in another statement doesn't cover this one.
  assert.equal(roleProblems([{ tag: '0100_a', sql: `${guarded}--> statement-breakpoint\n${revoke}` }]).length, 1);
  assert.deepEqual(roleProblems([{ tag: '0100_a', sql: `-- showbook_query\n${guarded}` }]), []);
  assert.deepEqual(roleProblems([{ tag: '0027_admin_query_role', sql: revoke }]), []);
});
