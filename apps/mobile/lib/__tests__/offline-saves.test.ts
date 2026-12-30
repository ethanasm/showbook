/**
 * Saves made with a bad connection: nothing is lost, sent twice, or put back
 * over something newer. Runs the runner, the outbox and the replay together
 * on a real SQLite database.
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { QueryClient } from '@tanstack/react-query';

import {
  __setSQLiteModuleForTest,
  clearCacheOnSignOut,
  discardQueuedWrites,
  getCacheOutbox,
  openCacheDatabase,
  setCacheUser,
} from '../cache/db';
import { applyMigrations } from '../cache/schema';
import { onOutboxSyncRequested, replaces, withTargetLock, writeTarget } from '../cache/outbox-order';
import { __setOutboxClockForTest, type PendingWrite } from '../cache/outbox';
import { patchShowsLists } from '../cache/invalidate';
import { queuedMessage, runOptimisticMutation, saveOrQueue } from '../mutations/index';
import { replayOutbox } from '../network';
import { isTerminal, shouldQueue } from '../write-errors';

const files = new Map<string, DatabaseSync>();

function handle(db: DatabaseSync) {
  const args = (params?: unknown[]): SQLInputValue[] => (params ?? []) as SQLInputValue[];
  return {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, params?: unknown[]) => db.prepare(sql).run(...args(params)),
    getFirstAsync: async <T>(sql: string, params?: unknown[]) =>
      (db.prepare(sql).get(...args(params)) ?? null) as T | null,
    getAllAsync: async <T>(sql: string, params?: unknown[]) =>
      db.prepare(sql).all(...args(params)) as T[],
  };
}

const http = (httpStatus: number, message = `status ${httpStatus}`): Error =>
  Object.assign(new Error(message), { data: { httpStatus } });
const offline = (): Error => new TypeError('Network request failed');

const SHOW = 'show-1';
const note = (notes: string, call: () => Promise<unknown>) =>
  saveOrQueue({
    mutation: 'shows.setNotes',
    input: { showId: SHOW, notes },
    outbox: getCacheOutbox(),
    call,
  });
const pending = async (): Promise<PendingWrite[]> => getCacheOutbox().list();
const noWait = async (): Promise<void> => undefined;

beforeEach(async () => {
  let now = 1_000;
  __setOutboxClockForTest(() => (now += 1));
  __setSQLiteModuleForTest({
    async openDatabaseAsync(name) {
      if (!files.has(name)) files.set(name, new DatabaseSync(':memory:'));
      return handle(files.get(name)!);
    },
    async deleteDatabaseAsync(name) {
      files.delete(name);
    },
  });
  setCacheUser('ana');
  await openCacheDatabase();
});

afterEach(async () => {
  await getCacheOutbox().clear();
  await clearCacheOnSignOut('ana');
  setCacheUser(null);
  __setSQLiteModuleForTest(null);
  __setOutboxClockForTest(Date.now);
});

describe('saveOrQueue', () => {
  it('counts a save as made when the server cannot be reached, and keeps it on screen', async () => {
    let screen = 'old';
    const outcome = await saveOrQueue({
      mutation: 'shows.setNotes',
      input: { showId: SHOW, notes: 'new' },
      outbox: getCacheOutbox(),
      call: async () => {
        throw offline();
      },
      optimistic: {
        snapshot: () => screen,
        apply: (input) => {
          screen = input.notes;
        },
        rollback: (before) => {
          screen = before;
        },
      },
    });
    assert.equal(outcome.status, 'queued');
    assert.equal(screen, 'new');
    assert.equal((await pending()).length, 1);
    assert.match(queuedMessage(outcome as { signedOut: boolean }), /back online/);
  });

  it('keeps a save made with an expired session for after the next sign-in', async () => {
    const outcome = await note('new', async () => {
      throw http(401);
    });
    assert.deepEqual([outcome.status, outcome.status === 'queued' && outcome.signedOut], ['queued', true]);
    assert.match(queuedMessage(outcome as { signedOut: boolean }), /sign in again/);
  });

  for (const status of [400, 404, 500]) {
    it(`says so and queues nothing when the server answers ${status}`, async () => {
      let screen = 'old';
      await assert.rejects(
        saveOrQueue({
          mutation: 'shows.update',
          input: { showId: SHOW },
          outbox: getCacheOutbox(),
          call: async () => {
            throw http(status);
          },
          optimistic: {
            snapshot: () => screen,
            apply: () => {
              screen = 'new';
            },
            rollback: (before) => {
              screen = before;
            },
          },
        }),
        new RegExp(String(status)),
      );
      assert.equal(screen, 'old');
      assert.deepEqual(await pending(), []);
    });
  }

  it('drops an older note once a newer one is saved', async () => {
    await note('older', async () => {
      throw offline();
    });
    const outcome = await note('newer', async () => 'ok');
    assert.equal(outcome.status, 'saved');
    assert.deepEqual(await pending(), []);
  });

  it('waits behind an older change to the same show, and asks for a sync', async () => {
    await saveOrQueue({
      mutation: 'shows.update',
      input: { showId: SHOW, notes: 'from the edit form' },
      outbox: getCacheOutbox(),
      call: async () => {
        throw offline();
      },
    });
    let asked = 0;
    const stop = onOutboxSyncRequested(() => (asked += 1));
    const outcome = await note('newer', async () => assert.fail('sent out of order'));
    stop();
    assert.equal(outcome.status, 'queued');
    assert.equal(asked, 1);

    const sent: string[] = [];
    await replayOutbox({ outbox: getCacheOutbox(), dispatch: async (w) => sent.push(w.mutation) });
    assert.deepEqual(sent, ['shows.update', 'shows.setNotes']);
  });

  it('is not sent a second time by a replay that runs while it is on its way', async () => {
    let answer!: () => void;
    const sent: string[] = [];
    const save = note('once', () => {
      sent.push('save');
      return new Promise<void>((resolve) => {
        answer = resolve;
      });
    });
    while (sent.length === 0) await new Promise((r) => setTimeout(r, 1));
    const replay = replayOutbox({
      outbox: getCacheOutbox(),
      dispatch: async () => sent.push('replay'),
    });
    answer();
    await Promise.all([save, replay]);
    assert.deepEqual(sent, ['save']);
  });

  it('skips a note that was typed over while it stood in line', async () => {
    let answer!: () => void;
    const sent: string[] = [];
    const first = note('a', () => {
      sent.push('a');
      return new Promise<void>((resolve) => {
        answer = resolve;
      });
    });
    while (sent.length === 0) await new Promise((r) => setTimeout(r, 1));
    const second = note('ab', async () => sent.push('ab'));
    const third = note('abc', async () => sent.push('abc'));
    while ((await pending()).length < 3) await new Promise((r) => setTimeout(r, 1));
    answer();
    await Promise.all([first, second, third]);
    assert.deepEqual(sent, ['a', 'abc']);
    assert.deepEqual(await pending(), []);
  });

  it('makes runOptimisticMutation say it is queued when it has to wait', async () => {
    const rename = (call: () => Promise<unknown>) =>
      runOptimisticMutation({
        mutation: 'venues.rename',
        input: { venueId: 'v1', name: 'x' },
        outbox: getCacheOutbox(),
        call,
      });
    await assert.rejects(rename(async () => Promise.reject(offline())), /Network/);
    await assert.rejects(rename(async () => 'ok'), /Saved on this phone/);
    assert.equal((await pending()).length, 2);
  });
});

describe('replayOutbox', () => {
  const queue = (mutation: PendingWrite['mutation'], payload: unknown, id: string) =>
    getCacheOutbox().enqueue({ id, mutation, payload });

  it('sends only the newest of several notes', async () => {
    await queue('shows.setNotes', { showId: SHOW, notes: 'a' }, 'a');
    await queue('shows.setNotes', { showId: SHOW, notes: 'b' }, 'b');
    const sent: string[] = [];
    const { applied } = await replayOutbox({
      outbox: getCacheOutbox(),
      dispatch: async (w) => sent.push(w.id),
    });
    assert.deepEqual(sent, ['b']);
    assert.deepEqual(applied.map((w) => w.id), ['b']);
    assert.deepEqual(await pending(), []);
  });

  it('puts a refused change aside, and sends it again only when asked', async () => {
    await queue('shows.update', { showId: SHOW }, 'bad');
    await queue('shows.setNotes', { showId: SHOW, notes: 'n' }, 'good');
    const outbox = getCacheOutbox();
    const sent: string[] = [];
    const dispatch = async (w: PendingWrite): Promise<void> => {
      sent.push(w.id);
      if (w.id === 'bad') throw http(400, 'Bad price');
    };
    const first = await replayOutbox({ outbox, dispatch });
    assert.deepEqual(first.refused.map((w) => w.id), ['bad']);
    assert.deepEqual(first.applied.map((w) => w.id), ['good']);
    const [row] = await pending();
    assert.deepEqual([row?.refused, row?.lastError], [true, 'Bad price']);

    await replayOutbox({ outbox, dispatch });
    assert.deepEqual(sent, ['bad', 'good']);
    await replayOutbox({ outbox, dispatch, includeRefused: true });
    assert.deepEqual(sent, ['bad', 'good', 'bad']);
  });

  it('holds back later changes to a show whose earlier one has to wait', async () => {
    await queue('shows.update', { showId: SHOW }, 'first');
    await queue('shows.setNotes', { showId: SHOW, notes: 'n' }, 'second');
    await queue('shows.setNotes', { showId: 'other', notes: 'n' }, 'other');
    const sent: string[] = [];
    await replayOutbox({
      outbox: getCacheOutbox(),
      sleep: noWait,
      backoffMs: [],
      dispatch: async (w) => {
        sent.push(w.id);
        if (w.id === 'first') throw http(503);
      },
    });
    assert.deepEqual(sent, ['first', 'other']);
    assert.deepEqual((await pending()).map((w) => w.id), ['first', 'second']);
  });

  it('stops at once without a connection or a session', async () => {
    for (const err of [offline(), http(401)]) {
      await getCacheOutbox().clear();
      await queue('shows.update', { showId: 's1' }, 'x');
      await queue('shows.update', { showId: 's2' }, 'y');
      const sent: string[] = [];
      await replayOutbox({
        outbox: getCacheOutbox(),
        sleep: noWait,
        backoffMs: [],
        dispatch: async (w) => {
          sent.push(w.id);
          throw err;
        },
      });
      assert.deepEqual(sent, ['x']);
      assert.ok((await pending()).every((w) => !w.refused));
    }
  });

  it('gives up on a change the server keeps failing on', async () => {
    await queue('shows.update', { showId: SHOW }, 'broken');
    const outbox = getCacheOutbox();
    const run = () =>
      replayOutbox({ outbox, sleep: noWait, dispatch: async () => Promise.reject(http(500)) });
    assert.equal((await run()).refused.length, 0);
    assert.equal((await run()).refused.length, 1);
    const [row] = await pending();
    assert.deepEqual([row?.attempts, row?.refused], [8, true]);
  });
});

describe('sign-out', () => {
  it('keeps unsent changes for the same account and hides them from another', async () => {
    await note('mine', async () => {
      throw http(401);
    });
    const db = handle(files.get('showbook-cache.db')!);
    await db.runAsync("INSERT INTO query_cache VALUES ('k', 'v', 1)");
    // From before rows had an owner.
    await db.runAsync(
      `INSERT INTO pending_writes (id, mutation, payload, created_at)
       VALUES ('legacy', 'shows.setNotes', '{"showId":"s9"}', 1)`,
    );
    await clearCacheOnSignOut('ana');
    assert.equal(await db.getFirstAsync('SELECT * FROM query_cache'), null);

    setCacheUser(null);
    assert.deepEqual(await pending(), []);
    setCacheUser('ben');
    assert.deepEqual(await pending(), []);
    assert.equal(await getCacheOutbox().get('legacy'), null);
    setCacheUser('ana');
    assert.equal((await pending()).length, 2);
  });

  it('deletes the file when nothing is waiting', async () => {
    await clearCacheOnSignOut('ana');
    assert.equal(files.size, 0);
  });

  it('discardQueuedWrites empties the outbox for a deleted account', async () => {
    await note('mine', async () => {
      throw offline();
    });
    await discardQueuedWrites();
    assert.deepEqual(await pending(), []);
  });
});

describe('outbox order', () => {
  it('groups writes by what they change', () => {
    const t = (mutation: PendingWrite['mutation'], payload: unknown) =>
      writeTarget({ mutation, payload });
    assert.equal(t('shows.create', { id: 's' }), t('shows.setNotes', { showId: 's' }));
    assert.notEqual(t('shows.create', { a: 1 }), t('shows.create', { a: 2 }));
    assert.equal(t('venues.follow', { venueId: 'v' }), t('venues.unfollow', { venueId: 'v' }));
    assert.notEqual(t('preferences.update', {}), t('preferences.addRegion', {}));
    assert.notEqual(t('spotify.createHypePlaylist', { showId: 's' }), 'show:s');
    assert.equal(t('discover.watchlist', null), 'discover.watchlist');
  });

  it('knows which writes make an older one pointless', () => {
    const w = (mutation: PendingWrite['mutation'], payload: object) => ({
      mutation,
      payload: { showId: 's', ...payload },
    });
    const del = w('shows.delete', {});
    assert.equal(replaces(del, w('shows.update', {})), true);
    assert.equal(replaces(del, { mutation: 'shows.create', payload: { id: 's' } }), false);
    assert.equal(replaces(w('shows.updateState', {}), w('shows.updateState', {})), false);
    const list = (performerId: string) => w('shows.setSetlist', { performerId });
    assert.equal(replaces(list('p1'), list('p1')), true);
    assert.equal(replaces(list('p1'), list('p2')), false);
  });

  it('runs one call per target at a time, and carries on after a failure', async () => {
    const order: string[] = [];
    const slow = withTargetLock('t', async () => {
      await new Promise((r) => setTimeout(r, 5));
      order.push('slow');
      throw new Error('x');
    });
    const next = withTargetLock('t', async () => order.push('next'));
    const other = withTargetLock('u', async () => order.push('other'));
    await Promise.allSettled([slow, next, other]);
    assert.deepEqual(order, ['other', 'slow', 'next']);
  });
});

describe('write errors', () => {
  it('sorts failures into wait, tell the user, and give up', () => {
    const limit = Object.assign(new Error('limit'), {
      data: { httpStatus: 429, dailyLimit: { limit: 'spend', resetsAt: 'x' } },
    });
    const rows: [unknown, boolean, boolean][] = [
      [offline(), true, false],
      [http(503), true, false],
      [http(429), true, false],
      [http(401), true, false],
      [http(500), false, false],
      [limit, false, false],
      [http(400), false, true],
      [http(403), false, true],
    ];
    for (const [err, queue, terminal] of rows) {
      assert.deepEqual([shouldQueue(err), isTerminal(err)], [queue, terminal], String(err));
    }
  });
});

describe('migrations', () => {
  it('survives being cut off between adding a column and recording it', async () => {
    const raw = new DatabaseSync(':memory:');
    const db = handle(raw);
    await applyMigrations(db);
    await db.execAsync('PRAGMA user_version = 2');
    assert.equal(await applyMigrations(db), 4);
  });
});

describe('patchShowsLists', () => {
  it('changes or removes a show in every cached list, and can undo it', () => {
    const qc = new QueryClient();
    const rows = [{ id: 'a', state: 'ticketed' }, { id: 'b', state: 'past' }];
    const keys = [
      ['mobile', 'shows.list'],
      ['mobile', 'home', 'shows.list'],
      [['shows', 'list'], { input: {}, type: 'query' }],
    ];
    for (const key of keys) qc.setQueryData(key, rows);
    const undo = patchShowsLists(qc, 'a', null);
    for (const key of keys) assert.deepEqual(qc.getQueryData(key), [rows[1]]);
    undo();
    for (const key of keys) assert.deepEqual(qc.getQueryData(key), rows);
    patchShowsLists(qc, 'a', { state: 'past' });
    assert.deepEqual(qc.getQueryData<typeof rows>(keys[0]!)?.[0], { id: 'a', state: 'past' });
  });
});
