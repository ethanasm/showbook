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
  lazyCacheSqliteLike,
  openCacheDatabase,
  setCacheUser,
} from '../cache/db';
import { applyMigrations, MIGRATIONS } from '../cache/schema';
import { onOutboxSyncRequested, replaces, withTargetLock, writeTarget } from '../cache/outbox-order';
import { __setOutboxClockForTest, createOutbox, type PendingWrite } from '../cache/outbox';
import { invalidateAllShowsLists, patchShowsLists } from '../cache/invalidate';
import { queuedMessage, runOptimisticMutation, saveOrQueue, saveTogether } from '../mutations/index';
import { replayOutbox } from '../network';
import { isTerminal, shouldQueue, swallowAlreadyInState } from '../write-errors';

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

/** The next statement like this one stops until `go`, before or after it runs. */
let hold: { sql: RegExp; at: 'before' | 'after'; reached: () => void; go: Promise<void> } | null = null;
function holdNext(sql: RegExp, at: 'before' | 'after') {
  let reached = (): void => undefined;
  let go = (): void => undefined;
  const stopped = new Promise<void>((resolve) => (reached = resolve));
  hold = { sql, at, reached, go: new Promise<void>((resolve) => (go = resolve)) };
  return { stopped, go };
}
function slow(db: ReturnType<typeof handle>): ReturnType<typeof handle> {
  const wait = <A extends unknown[], R>(run: (sql: string, ...rest: A) => Promise<R>) =>
    async (sql: string, ...rest: A): Promise<R> => {
      const mine = hold?.sql.test(sql) ? hold : null;
      if (mine) hold = null;
      if (mine?.at === 'before') {
        mine.reached();
        await mine.go;
      }
      const result = await run(sql, ...rest);
      if (mine?.at === 'after') {
        mine.reached();
        await mine.go;
      }
      return result;
    };
  return {
    execAsync: db.execAsync,
    runAsync: wait(db.runAsync),
    getFirstAsync: wait(db.getFirstAsync) as typeof db.getFirstAsync,
    getAllAsync: wait(db.getAllAsync) as typeof db.getAllAsync,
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
      return slow(handle(files.get(name)!));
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

  for (const status of [400, 500]) {
    it(`keeps the older queued note when the newer one gets a ${status}`, async () => {
      await note('older', async () => {
        throw offline();
      });
      let asked = 0;
      const stop = onOutboxSyncRequested(() => (asked += 1));
      await assert.rejects(note('newer', async () => Promise.reject(http(status))));
      stop();
      const notes = (await pending()).map((w) => (w.payload as { notes: string }).notes);
      assert.deepEqual([notes, asked], [['older'], 1]);
    });
  }

  it('leaves one pending change for a note saved several times offline', async () => {
    for (const text of ['a', 'ab', 'abc']) {
      await note(text, async () => {
        throw offline();
      });
    }
    const notes = (await pending()).map((w) => (w.payload as { notes: string }).notes);
    assert.deepEqual(notes, ['abc']);
  });

  it('leaves one pending note when notes wait behind another change to the show', async () => {
    await saveOrQueue({
      mutation: 'shows.updateState',
      input: { showId: SHOW, newState: 'past' },
      outbox: getCacheOutbox(),
      call: async () => Promise.reject(offline()),
    });
    for (const text of ['a', 'ab', 'abc']) {
      await note(text, async () => assert.fail('sent out of order'));
    }
    const rows = await pending();
    assert.deepEqual(rows.map((w) => w.mutation), ['shows.updateState', 'shows.setNotes']);
    assert.equal((rows[1]!.payload as { notes: string }).notes, 'abc');
  });

  it('keeps the older note when the newer one is discarded while it is being sent', async () => {
    await note('older', async () => Promise.reject(offline()));
    await note('newer', async () => {
      await getCacheOutbox().drop((await pending()).at(-1)!.id);
      throw offline();
    });
    const notes = (await pending()).map((w) => (w.payload as { notes: string }).notes);
    assert.deepEqual(notes, ['older']);
  });

  it('keeps the edits of a show whose delete is queued', async () => {
    await note('mine', async () => {
      throw offline();
    });
    await saveOrQueue({
      mutation: 'shows.delete',
      input: { showId: SHOW },
      outbox: getCacheOutbox(),
      call: async () => Promise.reject(offline()),
    });
    assert.deepEqual((await pending()).map((w) => w.mutation), ['shows.setNotes', 'shows.delete']);
  });

  it('keeps the queued edits of a show whose delete is refused', async () => {
    await note('mine', async () => {
      throw offline();
    });
    await assert.rejects(
      saveOrQueue({
        mutation: 'shows.delete',
        input: { showId: SHOW },
        outbox: getCacheOutbox(),
        call: async () => Promise.reject(http(500)),
      }),
    );
    assert.deepEqual((await pending()).map((w) => w.mutation), ['shows.setNotes']);
  });

  it('does not send a waiting save after another user signs in, or after a discard', async () => {
    for (const leave of [
      async () => setCacheUser('ben'),
      async () => getCacheOutbox().drop((await pending()).at(-1)!.id),
    ]) {
      setCacheUser('ana');
      await getCacheOutbox().clear();
      let answer!: () => void;
      let started = false;
      const first = note('a', () => {
        started = true;
        return new Promise<void>((resolve) => {
          answer = resolve;
        });
      });
      while (!started) await new Promise((r) => setTimeout(r, 1));
      const second = saveOrQueue({
        mutation: 'shows.update',
        input: { showId: SHOW },
        outbox: getCacheOutbox(),
        call: async () => assert.fail('sent as the wrong user'),
      });
      while ((await pending()).length < 2) await new Promise((r) => setTimeout(r, 1));
      await leave();
      answer();
      await first;
      assert.equal((await second).status, 'queued');
    }
    setCacheUser('ana');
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

  it('sends every edit of doors and entry, and keeps one the server turns down', async () => {
    const plan = (entrance: string, call: () => Promise<unknown>) =>
      saveOrQueue({ mutation: 'shows.setPlan', input: { showId: SHOW, entrance }, outbox: getCacheOutbox(), call });
    const lost = async () => {
      throw offline();
    };
    await plan('South gate', lost);
    // Changes only what was edited since the first, so that one has to go too.
    await plan('East gate', async () => assert.fail('sent out of order'));
    assert.equal((await pending()).length, 2);

    const sent: unknown[] = [];
    const { refused } = await replayOutbox({
      outbox: getCacheOutbox(),
      dispatch: async ({ payload }) => {
        const { entrance } = payload as { entrance: string };
        sent.push(entrance);
        if (entrance === 'South gate') throw http(409, 'Changed elsewhere too: entrance.');
      },
    });
    assert.deepEqual(sent, ['South gate', 'East gate']);
    assert.equal(refused.length, 1);
    const [kept, ...others] = await pending();
    assert.deepEqual([kept?.refused, kept?.lastError, others.length], [true, 'Changed elsewhere too: entrance.', 0]);

    // Somebody else on this phone neither sees nor sends it.
    setCacheUser('ben');
    assert.deepEqual(await pending(), []);
    setCacheUser('ana');
    assert.equal((await pending()).length, 1);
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
    for (let pass = 1; pass < 8; pass += 1) assert.equal((await run()).refused.length, 0);
    assert.equal((await run()).refused.length, 1);
    assert.equal((await pending())[0]?.refused, true);
  });

  it('does not count failed tries without a connection towards giving up', async () => {
    await queue('shows.update', { showId: SHOW }, 'x');
    const outbox = getCacheOutbox();
    for (let i = 0; i < 20; i += 1) await outbox.recordFailure('x', 'offline');
    const { refused } = await replayOutbox({
      outbox,
      sleep: noWait,
      dispatch: async () => Promise.reject(http(500)),
    });
    assert.deepEqual(refused, []);
  });

  it('sends the older note when the server refuses the newer one', async () => {
    await queue('shows.setNotes', { showId: SHOW, notes: 'a' }, 'a');
    await queue('shows.setNotes', { showId: SHOW, notes: 'too long' }, 'b');
    const sent: string[] = [];
    const { applied, refused } = await replayOutbox({
      outbox: getCacheOutbox(),
      dispatch: async (w) => {
        sent.push(w.id);
        if (w.id === 'b') throw http(400);
      },
    });
    assert.deepEqual(sent, ['b', 'a']);
    assert.deepEqual([applied.map((w) => w.id), refused.map((w) => w.id)], [['a'], ['b']]);
    assert.deepEqual((await pending()).map((w) => w.id), ['b']);
  });

  it('keeps the order things were saved in when the clock goes back', async () => {
    __setOutboxClockForTest(() => 9_000);
    await queue('shows.setNotes', { showId: SHOW, notes: 'older' }, 'older');
    __setOutboxClockForTest(() => 1);
    await queue('shows.setNotes', { showId: SHOW, notes: 'newer' }, 'newer');
    const sent: string[] = [];
    await replayOutbox({ outbox: getCacheOutbox(), dispatch: async (w) => sent.push(w.id) });
    assert.deepEqual(sent, ['newer']);
  });
});

describe('saveTogether', () => {
  it('sends in order even when the phone is slow to write the first', async () => {
    const sent: string[] = [];
    const held = holdNext(/^INSERT INTO pending_writes/, 'before');
    const saving = saveTogether(['a', 'b'], (performerId) =>
      saveOrQueue({
        mutation: 'shows.setSetlist',
        input: { showId: SHOW, performerId, setlist: { sections: [] } },
        outbox: getCacheOutbox(),
        call: async () => sent.push(performerId),
      }),
    );
    await held.stopped;
    await new Promise((resolve) => setTimeout(resolve, 10));
    held.go();
    assert.deepEqual([(await saving).queued, sent], [null, ['a', 'b']]);
  });

  it('sends in order, and says which were turned down', async () => {
    const sent: string[] = [];
    const { done, queued, failed } = await saveTogether(['a', 'b', 'c'], (performerId) =>
      saveOrQueue({
        mutation: 'shows.setSetlist',
        input: { showId: SHOW, performerId, setlist: { sections: [] } },
        outbox: getCacheOutbox(),
        call: async () => {
          sent.push(performerId);
          if (performerId === 'b') throw http(400);
        },
      }),
    );
    assert.deepEqual([sent[0], sent[1], done, queued?.signedOut], ['a', 'b', ['a', 'c'], queued ? false : undefined]);
    assert.match(String((failed?.err as Error).message), /400/);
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

    setCacheUser('ben');
    assert.deepEqual(await pending(), []);
    assert.equal(await getCacheOutbox().get('legacy'), null);
    setCacheUser('ana');
    assert.equal((await pending()).length, 2);
  });

  it('does not put the old list back when a change fails after sign-out', async () => {
    for (const run of [saveOrQueue, runOptimisticMutation]) {
      for (const next of [undefined, ['bens'], null]) {
        const signOut = next !== null;
        const qc = new QueryClient();
        const key = ['mobile', 'venues.followed'];
        qc.setQueryData(key, ['old']);
        await assert.rejects(
          run({
            mutation: 'venues.follow',
            input: { venueId: 'v' },
            outbox: getCacheOutbox(),
            optimistic: {
              snapshot: () => qc.getQueryData(key),
              apply: () => qc.setQueryData(key, ['old', 'v']),
              rollback: (snap) => qc.setQueryData(key, snap),
            },
            call: async () => {
              if (signOut) {
                qc.clear();
                await clearCacheOnSignOut('ana');
                setCacheUser('ben');
                qc.setQueryData(key, next);
              }
              throw http(400);
            },
          }),
        );
        assert.deepEqual(qc.getQueryData(key), signOut ? next : ['old']);
        setCacheUser('ana');
      }
    }
  });

  it('gives a note saved on the way out to the user who wrote it', async () => {
    await note('one', async () => {
      throw http(401);
    });
    await clearCacheOnSignOut('ana');
    await note('two', async () => {
      throw http(401);
    });
    setCacheUser('ben');
    assert.deepEqual(await pending(), []);
    setCacheUser('ana');
    assert.deepEqual((await pending()).map((w) => (w.payload as { notes: string }).notes), ['two']);
  });

  it('keeps the changes when the cached queries cannot be wiped, and wipes them later', async () => {
    await note('mine', async () => {
      throw offline();
    });
    const raw = files.get('showbook-cache.db')!;
    const db = handle(raw);
    await db.runAsync("INSERT INTO query_cache VALUES ('k', 'v', 1)");
    await db.execAsync(
      "CREATE TRIGGER busy BEFORE DELETE ON query_cache BEGIN SELECT RAISE(ABORT, 'database is locked'); END",
    );
    await clearCacheOnSignOut('ana');
    assert.equal((await pending()).length, 1);
    const read = () => lazyCacheSqliteLike().getFirstAsync('SELECT * FROM query_cache');
    await assert.rejects(read(), /locked/);
    await db.execAsync('DROP TRIGGER busy');
    assert.equal(await read(), null);
    assert.equal((await pending()).length, 1);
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

describe('someone else signs in while a save is under way', () => {
  const signInAsBen = async (): Promise<void> => {
    await clearCacheOnSignOut('ana');
    setCacheUser('ben');
  };
  const replay = (sent: string[], as: string) =>
    replayOutbox({ outbox: getCacheOutbox(), dispatch: async (w) => sent.push(`${as}:${w.id}`), sleep: noWait });

  for (const [when, sql, at] of [
    ['before it is on the phone', /^INSERT INTO pending_writes/, 'before'],
    ['after it is on the phone', /^INSERT INTO pending_writes/, 'after'],
    ['just before it is sent', /FROM pending_writes\s+WHERE user_id/, 'after'],
  ] as const) {
    for (const [name, run] of [['saveOrQueue', saveOrQueue], ['runOptimisticMutation', runOptimisticMutation]] as const) {
      it(`${name} never sends it as them, and it goes out once for its owner: ${when}`, async () => {
        const sent: string[] = [];
        const held = holdNext(sql, at);
        const saving = run({
          mutation: 'shows.create',
          input: { id: SHOW, seat: 'A1' },
          outbox: getCacheOutbox(),
          pendingId: 'w',
          call: async () => sent.push('call'),
        }).then(
          (outcome) => ('status' in outcome && outcome.status === 'queued' ? queuedMessage(outcome) : 'saved'),
          (err: Error) => err.message,
        );
        await held.stopped;
        await signInAsBen();
        held.go();
        assert.match(await saving, /sign in again/);

        assert.deepEqual(await pending(), []);
        await replay(sent, 'ben');
        assert.deepEqual(sent, []);

        await clearCacheOnSignOut('ben');
        setCacheUser('ana');
        await replay(sent, 'ana');
        await replay(sent, 'ana');
        assert.deepEqual(sent, ['ana:w']);
      });
    }
  }

  for (const [when, sql, at] of [
    ['before it is on the phone', /^INSERT INTO pending_writes/, 'before'],
    ['just before it is sent', /FROM pending_writes\s+WHERE user_id/, 'after'],
  ] as const) {
    it(`a save begun after the sign-out is not sent as them either: ${when}`, async () => {
      await clearCacheOnSignOut('ana');
      const sent: string[] = [];
      const held = holdNext(sql, at);
      const saving = note('late', async () => sent.push('call'));
      await held.stopped;
      setCacheUser('ben');
      held.go();
      assert.equal((await saving).status, 'queued');
      await replay(sent, 'ben');
      assert.deepEqual(sent, []);
      setCacheUser('ana');
      assert.equal((await pending()).length, 1);
    });
  }

  it('keeps every save from one tap with the person who tapped', async () => {
    const sent: string[] = [];
    let answer = (): void => undefined;
    const answered = new Promise<void>((resolve) => (answer = resolve));
    let started = (): void => undefined;
    const sending = new Promise<void>((resolve) => (started = resolve));
    const saving = saveTogether(['p1', 'p2'], (performerId) =>
      saveOrQueue({
        mutation: 'shows.setSetlist',
        input: { showId: SHOW, performerId, setlist: { sections: [] } },
        outbox: getCacheOutbox(),
        call: async () => {
          sent.push(performerId);
          started();
          await answered;
        },
      }),
    );
    await sending;
    await signInAsBen();
    answer();
    assert.deepEqual(await saving, { done: ['p1', 'p2'], queued: { signedOut: true }, failed: null });
    assert.deepEqual(sent, ['p1']);
    assert.deepEqual(await pending(), []);
    setCacheUser('ana');
    assert.deepEqual((await pending()).map((w) => (w.payload as { performerId: string }).performerId), ['p2']);
  });

  it('keeps a change written while sign-out was looking for one', async () => {
    const held = holdNext(/^SELECT id FROM pending_writes LIMIT/, 'after');
    const signingOut = clearCacheOnSignOut('ana');
    await held.stopped;
    await note('late', async () => {
      throw offline();
    });
    held.go();
    await signingOut;
    assert.equal((await pending()).length, 1);
  });

  it('a replay that had just read the change does not send it', async () => {
    await note('mine', async () => {
      throw offline();
    });
    const sent: string[] = [];
    const held = holdNext(/FROM pending_writes WHERE id/, 'after');
    const replaying = replay(sent, 'ana');
    await held.stopped;
    await signInAsBen();
    held.go();
    await replaying;
    assert.deepEqual(sent, []);
    setCacheUser('ana');
    assert.equal((await pending()).length, 1);
  });

  it('a save made while the old file is being deleted goes into the new one', async () => {
    let deleted = (): void => undefined;
    const go = new Promise<void>((resolve) => (deleted = resolve));
    __setSQLiteModuleForTest({
      openDatabaseAsync: async (name) => {
        if (!files.has(name)) files.set(name, new DatabaseSync(':memory:'));
        return handle(files.get(name)!);
      },
      deleteDatabaseAsync: async (name) => {
        await go;
        files.delete(name);
      },
    });
    const signingOut = clearCacheOnSignOut('ana');
    await new Promise((resolve) => setTimeout(resolve, 10));
    const saving = note('late', async () => {
      throw offline();
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    deleted();
    await signingOut;
    await saving;
    const inFile = files.get('showbook-cache.db')?.prepare('SELECT payload FROM pending_writes').all() ?? [];
    assert.equal(inFile.length, 1);
  });
});

describe('outbox order', () => {
  it('sends "I went" and its Undo in order, and ends with tickets', async () => {
    for (const newState of ['past', 'ticketed']) {
      const outcome = await saveOrQueue({
        mutation: 'shows.updateState',
        input: { showId: SHOW, newState },
        outbox: getCacheOutbox(),
        call: async () => {
          throw offline();
        },
      });
      assert.equal(outcome.status, 'queued');
    }
    const sent: string[] = [];
    await replayOutbox({
      outbox: getCacheOutbox(),
      dispatch: async (w) => sent.push((w.payload as { newState: string }).newState),
    });
    assert.deepEqual(sent, ['past', 'ticketed']);
    assert.deepEqual(await pending(), []);
  });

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
  it('counts a record that is already gone, or already there, as done', async () => {
    for (const status of [404, 409]) {
      assert.deepEqual(await swallowAlreadyInState(async () => Promise.reject(http(status))), {
        success: true,
      });
    }
    await assert.rejects(swallowAlreadyInState(async () => Promise.reject(http(400))));
    assert.equal(await swallowAlreadyInState(async () => 'ok'), 'ok');
  });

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
  it('keeps and sends what an older version of the app had queued', async () => {
    const raw = new DatabaseSync(':memory:');
    const db = handle(raw);
    for (const m of MIGRATIONS.filter((x) => x.version <= 2)) {
      for (const sql of m.statements) raw.exec(sql);
    }
    raw.exec('PRAGMA user_version = 2');
    raw.exec(`INSERT INTO pending_writes (id, mutation, payload, created_at, attempts, last_error)
      VALUES ('old-1', 'shows.setNotes', '{"showId":"s","notes":"a"}', 5, 3, 'offline'),
             ('old-2', 'shows.setNotes', '{"showId":"s","notes":"b"}', 6, 0, NULL),
             ('old-3', 'shows.create', '{"kind":"concert"}', 7, 1, 'offline')`);
    await applyMigrations(db);
    const outbox = createOutbox(db, { userId: () => 'ana' });
    assert.deepEqual(
      (await outbox.list()).map((w) => [w.id, w.attempts, w.refused]),
      [
        ['old-1', 3, false],
        ['old-2', 0, false],
        ['old-3', 1, false],
      ],
    );
    const sent: string[] = [];
    await replayOutbox({ outbox, dispatch: async (w) => sent.push(w.id) });
    assert.deepEqual(sent, ['old-2', 'old-3']);
    assert.deepEqual(await outbox.list(), []);
  });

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
      ['mobile', 'shows.listForMap'],
      [['shows', 'list'], { input: {}, type: 'query' }],
      ['mobile', 'artist', 'p1', 'shows'],
      ['mobile', 'venue', 'v1', 'shows'],
    ];
    const media = ['mobile', 'artist', 'p1', 'media'];
    qc.setQueryData(media, rows);
    for (const key of keys) qc.setQueryData(key, rows);
    const undo = patchShowsLists(qc, 'a', null);
    for (const key of keys) assert.deepEqual(qc.getQueryData(key), [rows[1]]);
    undo();
    for (const key of keys) assert.deepEqual(qc.getQueryData(key), rows);
    patchShowsLists(qc, 'a', { state: 'past' });
    for (const key of keys) {
      assert.deepEqual(qc.getQueryData<typeof rows>(key)?.[0], { id: 'a', state: 'past' });
    }
    assert.deepEqual(qc.getQueryData(media), rows);
  });

  it('refetches the artist and venue pages after a show changed', () => {
    const qc = new QueryClient();
    const stale = [
      ['mobile', 'artist', 'p1', 'shows'],
      ['mobile', 'artist', 'p1', 'detail'],
      ['mobile', 'venue', 'v1', 'shows'],
      ['mobile', 'artists', 'list'],
      ['mobile', 'venues', 'list'],
    ];
    const fresh = [
      ['mobile', 'artist', 'p1', 'media'],
      ['mobile', 'artists', 'followed'],
    ];
    for (const key of [...stale, ...fresh]) qc.setQueryData(key, []);
    invalidateAllShowsLists(qc, { shows: { list: { invalidate: async () => undefined } } });
    for (const key of stale) assert.equal(qc.getQueryState(key)?.isInvalidated, true, key.join('/'));
    for (const key of fresh) assert.equal(qc.getQueryState(key)?.isInvalidated, false, key.join('/'));
  });
});
