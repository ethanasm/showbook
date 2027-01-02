#!/usr/bin/env node
// Guard the Drizzle migration journal's ordering.
//
// The pg migrator does not compare tags. It reads the newest `created_at`
// in `drizzle.__drizzle_migrations` and applies only the journal entries
// whose `when` is later than that. So an entry whose `when` is earlier than
// an entry already applied in prod is skipped, silently, forever. That
// happens when two branches each add a migration and the one that merges
// second keeps the smaller timestamp, or when a migration is renumbered by
// hand and its `when` is not moved with it.
//
// This fails when, reading the journal in file order:
//   - `idx` does not strictly increase
//   - `when` does not strictly increase
//   - an entry's tag has no .sql file, or a .sql file has no entry
//   - a migration uses the `showbook_query` role without checking it exists
//
// Usage: node scripts/check-migration-journal.mjs [drizzle-dir]

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Entries that were already out of order when this check was added
 * (2026-12) and are applied everywhere. Their `when` is left alone: the
 * journal is history. Nothing new goes in this list; fix the `when`.
 */
export const GRANDFATHERED = new Set(['0009_drop_show_day_reminder']);

/**
 * @param {{ idx: number, when: number, tag: string }[]} entries
 * @param {string[]} sqlTags tags of the .sql files on disk (no extension)
 * @param {Set<string>} [grandfathered] tags exempt from the `when` test
 * @returns {string[]} problems, empty when the journal is sound
 */
export function journalProblems(entries, sqlTags, grandfathered = GRANDFATHERED) {
  const problems = [];
  // The latest `when` seen so far, and the entry that carries it. Compared
  // against every earlier entry, not only the previous one, because that
  // is what the migrator's "newer than the last applied" test amounts to.
  let latest = entries[0];
  for (let i = 1; i < entries.length; i++) {
    const prev = entries[i - 1];
    const cur = entries[i];
    if (!(cur.idx > prev.idx)) {
      problems.push(`idx does not increase: ${prev.tag} (idx ${prev.idx}) is followed by ${cur.tag} (idx ${cur.idx})`);
    }
    if (cur.when > latest.when) {
      latest = cur;
    } else if (!grandfathered.has(cur.tag)) {
      problems.push(
        `"when" does not increase: ${cur.tag} (${cur.when}) is not later than ${latest.tag} (${latest.when}). ` +
          'A database that already applied the earlier entry will skip this one. ' +
          `Set ${cur.tag}'s "when" to a value above ${latest.when}.`,
      );
    }
  }
  const journalTags = new Set(entries.map((e) => e.tag));
  const onDisk = new Set(sqlTags);
  for (const tag of journalTags) {
    if (!onDisk.has(tag)) problems.push(`journal entry ${tag} has no ${tag}.sql`);
  }
  for (const tag of onDisk) {
    if (!journalTags.has(tag)) problems.push(`${tag}.sql has no journal entry, so it never runs`);
  }
  if (journalTags.size !== entries.length) problems.push('the journal lists a tag twice');
  return problems;
}

/**
 * Roles belong to the server, not the database, so a database restored from a
 * dump on a new one has no `showbook_query`, whatever migration 0027 did. Naming
 * it there is an error that undoes every pending migration and stops the deploy.
 *
 * @param {{ tag: string, sql: string }[]} files
 * @returns {string[]}
 */
export function roleProblems(files) {
  return files.flatMap(({ tag, sql }) => {
    if (tag === '0027_admin_query_role') return []; // Makes the role.
    const unguarded = sql
      .split('--> statement-breakpoint')
      .map((statement) => statement.replace(/^\s*--.*$/gm, ''))
      .some((statement) => statement.includes('showbook_query') && !statement.includes('pg_roles'));
    return unguarded
      ? [`${tag} uses the role showbook_query without checking pg_roles first. A restored server may not have it.`]
      : [];
  });
}

function main() {
  const dir = resolve(process.argv[2] ?? join(repoRoot, 'packages/db/drizzle'));
  const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8'));
  const sqlTags = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => f.slice(0, -'.sql'.length));
  const problems = [
    ...journalProblems(journal.entries, sqlTags),
    ...roleProblems(sqlTags.map((tag) => ({ tag, sql: readFileSync(join(dir, `${tag}.sql`), 'utf8') }))),
  ];
  if (problems.length > 0) {
    process.stderr.write(`Migration journal problems in ${dir}:\n`);
    for (const p of problems) process.stderr.write(`  - ${p}\n`);
    process.exit(1);
  }
  process.stdout.write(`Migration journal ok: ${journal.entries.length} entries, idx and "when" increasing.\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
