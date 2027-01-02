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
  pushDeliveries: 'which of the phones a notification went to, for retries',
  setlistSongAppearances: 'an index rebuilt from the setlists in `shows`',
};
const SECRET = 'a sign-in secret';
/** Columns the export leaves out of the tables it reads one column at a time. */
const COLUMNS_NOT_EXPORTED: Record<string, Record<string, string>> = {
  users: {
    appleMusicPlaylistsPublic: 'unused',
    checkoutBusyUntil: 'a claim held for seconds while the payment page opens',
  },
  accounts: {
    type: 'the protocol, the same for everyone',
    token_type: 'the protocol, the same for everyone',
    refresh_token: SECRET,
    access_token: SECRET,
    id_token: SECRET,
    session_state: SECRET,
    expires_at: 'when a secret we leave out ends',
  },
  userSpotifyTokens: {
    accessTokenEnc: SECRET,
    refreshTokenEnc: SECRET,
    expiresAt: 'when a secret we leave out ends',
    lastRefreshedAt: 'when a secret we leave out was renewed',
  },
  userAppleMusicTokens: { userTokenEnc: SECRET },
  userSubscriptions: {
    untoldSince: 'work still to do',
    tellingUntil: 'a claim held for seconds while that is done',
    lastEventAt: 'when we last heard from the store',
    updatedAt: 'when we last heard from the store',
  },
  emailImports: { messageKey: 'a one-way fingerprint, named on /privacy' },
  showPasses: { restoredFor: 'the id of an event, not about the user' },
  pushDevices: {
    installationId: 'made up by the app, means nothing outside it',
    token: 'whoever has it and our key could write to the phone',
  },
  pushNotifications: {
    dedupeKey: 'the other columns run together',
    performanceId: 'about the event, not the user',
    performanceRevision: 'about the event, not the user',
    noticeId: 'the notices are in the file by their title',
  },
  showNotices: {
    subject: 'the artist and venue, which are in the file, run together',
    announcementId: 'about the event, not the user',
    performanceId: 'about the event, not the user',
    firstDate: 'the first of the dates',
    lastDate: 'the last of the dates',
  },
  calendarFeeds: { token: SECRET },
  showSchedules: {
    refundAt: 'the exported deadline as an instant',
    refundReplaced: 'whether the page calls the deadline new',
    calendarSequence: 'a count for the calendar apps',
    calendarHash: 'a one-way fingerprint',
  },
  saleReminders: { saleId: 'exported as the sale itself' },
  showPassUses: { submissionKey: 'a one-way fingerprint' },
  mcpOauthGrants: { clientId: 'exported as the name of the assistant' },
  userDigestEntries: {
    announcementId: 'exported as the announcement itself',
    position: 'exported as the order',
  },
  showAnnouncementLinks: { announcementId: 'exported as the announcement itself' },
  predictionSnapshots: {
    corpusSignature: 'about the artist, not the user',
    predictionJson: 'about the artist, not the user',
  },
};

const source = readFileSync(new URL('../build-account-export.ts', import.meta.url), 'utf8');
const tables = Object.entries(schema).flatMap(([name, value]) =>
  is(value, PgTable) ? [{ name, table: value as PgTable }] : [],
);

/**
 * Tables with a foreign key to `users` or a user id column, or with a foreign
 * key to another such table. Data about a person in a table without either
 * can't be found here, so `/privacy` has to name it: the usage counters (made
 * outside the schema) and `usedTrials` (one-way fingerprints).
 */
function userTables(): string[] {
  const owned = new Set<PgTable>([schema.users]);
  for (let before = 0; before !== owned.size; ) {
    before = owned.size;
    for (const { table } of tables) {
      const { columns, foreignKeys } = getTableConfig(table);
      if (
        columns.some((c) => /(^|_)user_id$/.test(c.name) && c.name !== 'spotify_user_id') ||
        foreignKeys.some((fk) => owned.has(fk.reference().foreignTable))
      ) {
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

  it('reads every column of those tables', () => {
    const byName = new Map(tables.map(({ name, table }) => [name, table]));
    const missing = userTables()
      .filter((name) => !(name in NOT_EXPORTED))
      // `.select()` takes every column.
      .filter((name) => !new RegExp(`\\.select\\(\\)\\s*\\.from\\(${name}\\)`).test(source))
      .flatMap((name) =>
        Object.keys(getTableColumns(byName.get(name)!))
          .filter((column) => !['id', 'userId', 'servedToUserId'].includes(column))
          .filter((column) => !(column in (COLUMNS_NOT_EXPORTED[name] ?? {})))
          .filter((column) => !new RegExp(`\\b${name}\\.${column}\\b`).test(source))
          .map((column) => `${name}.${column}`),
      );
    assert.deepEqual(missing, []);
  });
});
