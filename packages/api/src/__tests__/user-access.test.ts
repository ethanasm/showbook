/**
 * Unit tests for operator-controlled access: the limit parsing, the access
 * readers, the auth middleware's refusals, and the pieces of the spend
 * report that work without a database. The Postgres behaviour (limits under
 * a real count, the admin procedures, the report itself) is in
 * `user-access.integration.test.ts`.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { TRPCError } from '@trpc/server';
import { counterKey, Limit, Scope, scopeMap, Window } from 'mcp-budget-governor';

import { _resetBudgetCountersForTests, budgetBackend } from '../budget';
import { runAsUser } from '../cost-actor';
import { isDailyLimitError } from '../daily-limit';
import { accountRouter } from '../routers/account';
import { enrichmentRouter } from '../routers/enrichment';
import { spotifyRouter } from '../routers/spotify';
import { spotifyImportRouter } from '../routers/spotify-import';
import { chargePaidCall, skuPriceMicros, spendCounterKeys } from '../spend';
import { dailySpendReport, pruneOldSpendCounters } from '../spend-report';
import {
  featureDisabledError,
  featureUserLimit,
  getUserAccess,
  isUserActive,
  userHasFeature,
} from '../user-access';
import { fakeCtx, makeFakeDb } from './_fake-db';

const ENV = [
  'SHOWBOOK_GMAIL_MAX_USERS',
  'SHOWBOOK_SPOTIFY_MAX_USERS',
  'SHOWBOOK_USER_DAILY_BUDGET_USD',
  'SHOWBOOK_MAX_USERS',
  'DATABASE_URL',
] as const;
const saved = new Map<string, string | undefined>();

beforeEach(async () => {
  for (const k of ENV) {
    saved.set(k, process.env[k]);
    delete process.env[k];
  }
  await _resetBudgetCountersForTests();
});

afterEach(() => {
  for (const k of ENV) {
    const v = saved.get(k);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

async function codeOf(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof TRPCError) return err.code;
    throw err;
  }
  return 'OK';
}

/** A db whose only scripted read is the access row. */
function accessDb(row: Record<string, unknown> | null) {
  const found = row && { spotifyEnabled: row.spotify, spotifyOn: true, appleMusicOn: true, ...row };
  return makeFakeDb({ authUserId: null, selectResults: [found ? [found] : []] }) as never;
}

describe('featureUserLimit', () => {
  it('defaults to the platform limits', () => {
    assert.equal(featureUserLimit('spotify'), 5);
    assert.equal(featureUserLimit('gmail'), 100);
  });

  it('reads the env override, zero included', () => {
    process.env.SHOWBOOK_SPOTIFY_MAX_USERS = '25';
    process.env.SHOWBOOK_GMAIL_MAX_USERS = '0';
    assert.equal(featureUserLimit('spotify'), 25);
    assert.equal(featureUserLimit('gmail'), 0);
  });

  it('falls back on a value that is not a count', () => {
    process.env.SHOWBOOK_SPOTIFY_MAX_USERS = 'lots';
    process.env.SHOWBOOK_GMAIL_MAX_USERS = '-3';
    assert.equal(featureUserLimit('spotify'), 5);
    assert.equal(featureUserLimit('gmail'), 100);
  });
});

describe('access readers', () => {
  it('getUserAccess returns the flags, or null for a missing row', async () => {
    assert.deepEqual(
      await getUserAccess('u1', accessDb({ approved: true, gmail: false, spotify: true })),
      { approved: true, gmail: false, spotify: true, appleMusic: false },
    );
    assert.equal(await getUserAccess('gone', accessDb(null)), null);
  });

  it('isUserActive is false for a missing or un-approved account', async () => {
    assert.equal(await isUserActive('u1', accessDb({ approved: true, gmail: false, spotify: false })), true);
    assert.equal(await isUserActive('u1', accessDb({ approved: false, gmail: true, spotify: true })), false);
    assert.equal(await isUserActive('gone', accessDb(null)), false);
  });

  it('userHasFeature needs both the switch and approval', async () => {
    const on = { approved: true, gmail: true, spotify: false };
    assert.equal(await userHasFeature('u1', 'gmail', accessDb(on)), true);
    assert.equal(await userHasFeature('u1', 'spotify', accessDb(on)), false);
    assert.equal(
      await userHasFeature('u1', 'gmail', accessDb({ ...on, approved: false })),
      false,
    );
    assert.equal(await userHasFeature('gone', 'gmail', accessDb(null)), false);
  });

  it('featureDisabledError is a FORBIDDEN that names the feature', () => {
    const gmail = featureDisabledError('gmail');
    assert.equal(gmail.code, 'FORBIDDEN');
    assert.match(gmail.message, /Gmail import is not enabled/);
    assert.match(featureDisabledError('spotify').message, /Spotify is not enabled/);
  });
});

describe('auth middleware', () => {
  it('refuses an un-approved account as UNAUTHORIZED', async () => {
    const ctx = fakeCtx(makeFakeDb({ authAccess: { approved: false } }));
    assert.equal(await codeOf(() => accountRouter.createCaller(ctx as never).access()), 'UNAUTHORIZED');
  });

  it('account.access reports the switches', async () => {
    const ctx = fakeCtx(
      makeFakeDb({
        authAccess: { gmailEnabled: true, spotifyEnabled: false },
        selectResults: [[{ playlistsPublic: true }]],
      }),
    );
    assert.deepEqual(await accountRouter.createCaller(ctx as never).access(), {
      gmail: true,
      spotify: false,
      appleMusic: false,
      music: {
        spotify: { available: false, on: true },
        appleMusic: { available: false, on: true },
      },
      appleMusicPlaylistsPublic: true,
    });
  });

  it('refuses every Gmail procedure without the Gmail switch', async () => {
    const caller = () =>
      enrichmentRouter.createCaller(
        fakeCtx(makeFakeDb({ authAccess: { gmailEnabled: false } })) as never,
      );
    assert.equal(
      await codeOf(() => caller().gmailCollectMessages({ accessToken: 'x' })),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() => caller().bulkScanGmail({ accessToken: 'x' })),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() => caller().gmailProcessBatch({ accessToken: 'x', messageIds: ['m1'] })),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() =>
        caller().scanGmailForShow({ accessToken: 'x', headliner: 'Someone' } as never),
      ),
      'FORBIDDEN',
    );
  });

  it('refuses the Spotify import and export procedures without the Spotify switch', async () => {
    const off = () => fakeCtx(makeFakeDb({ authAccess: { spotifyEnabled: false } })) as never;
    const showId = '11111111-1111-4111-8111-111111111111';
    assert.equal(
      await codeOf(() => spotifyRouter.createCaller(off()).createHypePlaylist({ showId })),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() => spotifyRouter.createCaller(off()).createHeardPlaylist({ showId })),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() => spotifyImportRouter.createCaller(off()).listFollowed({})),
      'FORBIDDEN',
    );
    assert.equal(
      await codeOf(() =>
        spotifyImportRouter.createCaller(off()).importSelected({ artists: [] } as never),
      ),
      'FORBIDDEN',
    );
  });
});

describe('spend report without a database', () => {
  it('answers an empty report and prunes nothing', async () => {
    const report = await dailySpendReport(new Date('2026-12-11T15:00:00Z'));
    assert.equal(report.day, '2026-12-11');
    assert.equal(report.totalUsd, 0);
    assert.deepEqual(report.users, []);
    assert.equal(report.budgetUsd, 0.5);
    assert.equal(await pruneOldSpendCounters(), 0);
  });

  it('builds per-user counter keys as prefix + user id + suffix', () => {
    const day = new Date('2026-12-11T15:00:00Z');
    const keys = spendCounterKeys(day);
    assert.ok(keys.userSpend.prefix.includes('user_spend'));
    assert.ok(keys.capHit.prefix.includes('user_cap_hit'));
    assert.ok(keys.userSpend.suffix.endsWith('20261211'));
    assert.ok(keys.system.includes('system_spend'));
    assert.ok(keys.system.endsWith('20261211'));
    assert.notEqual(keys.userSpend.prefix, keys.capHit.prefix);
  });
});

describe('cap-hit marker', () => {
  it('is written once however many calls the cap refuses', async () => {
    const photo = skuPriceMicros('places.photo') / 1_000_000;
    process.env.SHOWBOOK_USER_DAILY_BUDGET_USD = String(photo);
    process.env.SHOWBOOK_MAX_USERS = '1000';
    const asUser = <T>(fn: () => Promise<T>) => runAsUser({ userId: 'cap-user', exempt: false }, fn);

    await asUser(() => chargePaidCall('places.photo'));
    for (let i = 0; i < 3; i++) {
      await assert.rejects(
        asUser(() => chargePaidCall('places.photo')),
        (err: unknown) => isDailyLimitError(err),
      );
    }
    // The marker is written off the refusal path.
    await new Promise((r) => setTimeout(r, 10));

    const keys = spendCounterKeys(new Date());
    const marker = await budgetBackend().peek(keys.capHit.prefix + 'cap-user' + keys.capHit.suffix);
    assert.equal(marker, 1);
    // Same key the library would build for that limit.
    const expected = counterKey(
      new Limit({ name: 'user_cap_hit', cap: 1, window: Window.DAY, scope: Scope.USER }),
      scopeMap({ user: 'cap-user' }),
      new Date(),
    );
    assert.equal(keys.capHit.prefix + 'cap-user' + keys.capHit.suffix, expected);
    // A user who never hit the cap has no marker.
    assert.equal(
      await budgetBackend().peek(keys.capHit.prefix + 'other-user' + keys.capHit.suffix),
      0,
    );
  });
});
