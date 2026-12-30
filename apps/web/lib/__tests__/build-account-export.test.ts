/**
 * "Download your data" has to keep up with the schema. This finds every table
 * that belongs to a user by its foreign keys and fails when
 * `buildAccountExport` doesn't read it. If a table really shouldn't be in the
 * file, add it below with the reason.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getTableColumns, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../../../../packages/db/schema';

const NOT_EXPORTED: Record<string, string> = {
  sessions: 'sign-in secrets',
  mcpOauthCodes: 'hashes of sign-in secrets',
  mcpOauthTokens: 'hashes of sign-in secrets',
  enrichmentQueue: 'which shows still need a setlist looked up; gone once found',
  setlistSongAppearances: 'an index rebuilt from the setlists in `shows`',
};
const USER_COLUMNS_NOT_EXPORTED: Record<string, string> = {
  id: 'read from the session',
  appleMusicPlaylistsPublic: 'unused',
};

const source = readFileSync(new URL('../build-account-export.ts', import.meta.url), 'utf8');
const tables = Object.entries(schema).flatMap(([name, value]) =>
  is(value, PgTable) ? [{ name, table: value as PgTable }] : [],
);

/** Tables with a foreign key to `users`, or to another table that has one. */
function userTables(): string[] {
  const owned = new Set<PgTable>([schema.users]);
  for (let before = 0; before !== owned.size; ) {
    before = owned.size;
    for (const { table } of tables) {
      if (getTableConfig(table).foreignKeys.some((fk) => owned.has(fk.reference().foreignTable))) {
        owned.add(table);
      }
    }
  }
  return tables.filter(({ table }) => owned.has(table)).map(({ name }) => name);
}

describe('buildAccountExport', () => {
  it('reads every table that belongs to a user', () => {
    const found = userTables();
    // The walk works: a direct key, one through shows, one through grants.
    for (const name of ['userVenueNames', 'showPerformers', 'mcpOauthTokens']) {
      assert.ok(found.includes(name), name);
    }
    const missing = found.filter(
      (name) => !(name in NOT_EXPORTED) && !source.includes(`.from(${name})`),
    );
    assert.deepEqual(missing, []);
  });

  it('reads every column of the user row', () => {
    const missing = Object.keys(getTableColumns(schema.users))
      .filter((key) => !(key in USER_COLUMNS_NOT_EXPORTED) && !source.includes(`users.${key},`));
    assert.deepEqual(missing, []);
  });
});
