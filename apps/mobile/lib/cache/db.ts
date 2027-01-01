/**
 * Process-wide cache database singleton.
 *
 * One `expo-sqlite` handle is opened on first request and reused by both
 * the React Query persister (`sqlite-storage.ts`) and the pending-writes
 * outbox (`outbox.ts`). Migrations run once on open. Sign-out goes through
 * `clearCacheOnSignOut()`, which deletes the file unless changes are still
 * waiting in it, so a different user never sees the previous user's cached
 * queries or outbox rows.
 *
 * Every consumer goes through `lazyCacheSqliteLike()`, which returns a
 * `SQLiteLike` whose methods open the singleton on first use and re-open
 * after a `deleteCacheDatabase()` call. That lets the outbox and persister
 * survive sign-out → sign-in cycles without retaining a stale handle.
 *
 * `expo-sqlite` is loaded via a lazy require so this module is safe to
 * import from `node:test` runs (which can't resolve the RN native
 * binding). Tests that exercise the outbox / replay layer don't actually
 * call `openCacheDatabase()` — they inject their own `SQLiteLike` via
 * `__setOutboxOpenerForTest` in `network.ts`.
 */

import { applyMigrations } from './schema';
import { createOutbox, type Outbox } from './outbox';
import type { SQLiteLike } from './sqlite-adapter';

interface SQLiteModule {
  openDatabaseAsync(name: string): Promise<SQLiteLikeNative>;
  deleteDatabaseAsync(name: string): Promise<void>;
}

interface SQLiteLikeNative {
  closeAsync?(): Promise<void>;
  execAsync(sql: string): Promise<unknown>;
  runAsync(sql: string, params?: unknown[]): Promise<unknown>;
  getFirstAsync<T = unknown>(sql: string, params?: unknown[]): Promise<T | null>;
  getAllAsync<T = unknown>(sql: string, params?: unknown[]): Promise<T[]>;
}

let _sqliteModule: SQLiteModule | null = null;
function loadSQLite(): SQLiteModule {
  if (_sqliteModule) return _sqliteModule;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  _sqliteModule = require('expo-sqlite') as SQLiteModule;
  return _sqliteModule;
}

/** Tests pass a stand-in; null restores expo-sqlite. */
export function __setSQLiteModuleForTest(module: SQLiteModule | null): void {
  _sqliteModule = module;
}

const DB_NAME = 'showbook-cache.db';

let _db: SQLiteLikeNative | null = null;
let _opening: Promise<SQLiteLikeNative> | null = null;
/** The file is being deleted. Opening waits, so nothing is written to it. */
let _deleting: Promise<void> | null = null;
/** Changes being written to the outbox right now, and how many have been. */
let _enqueuing = 0;
let _enqueued = 0;

/**
 * Open the cache database (once per process), apply pending migrations,
 * and return the singleton handle. Idempotent — concurrent callers share
 * the same in-flight open promise.
 */
export async function openCacheDatabase(): Promise<SQLiteLikeNative> {
  if (_db) return _db;
  if (_opening) return _opening;
  const SQLite = loadSQLite();
  _opening = (async () => {
    await _deleting;
    const handle = await SQLite.openDatabaseAsync(DB_NAME);
    await applyMigrations(handle as unknown as SQLiteLike);
    _db = handle;
    return handle;
  })();
  try {
    return await _opening;
  } finally {
    _opening = null;
  }
}

/** Close the singleton handle if it's open. Safe to call repeatedly. */
export async function closeCacheDatabase(): Promise<void> {
  const handle = _db;
  _db = null;
  _opening = null;
  if (!handle?.closeAsync) return;
  try {
    await handle.closeAsync();
  } catch {
    // Best-effort — the file is about to be deleted anyway.
  }
}

/**
 * Drop the cache database from disk, so the next user starts from an empty
 * cache. Resets the in-memory outbox singleton too.
 */
export function deleteCacheDatabase(): Promise<void> {
  const before = _deleting;
  const closed = closeCacheDatabase();
  _outbox = null;
  _wipeOwed = false;
  const deleting = (async () => {
    await before;
    await closed;
    try {
      await loadSQLite().deleteDatabaseAsync(DB_NAME);
    } catch {
      // The file may not exist yet (fresh install). That's fine.
    }
  })();
  _deleting = deleting;
  return deleting.then(() => {
    if (_deleting === deleting) _deleting = null;
  });
}

let _userId: string | null = null;
/** The last user's cached queries still have to go. */
let _wipeOwed = false;

/**
 * Whose queued writes the shared outbox holds: the last user who signed in.
 * It is not cleared on sign-out, because a screen that saves on its way out
 * can still be writing. Nothing is sent while signed out. Call it no later
 * than requests start to carry the new session, or such a late save could be
 * sent with it.
 */
export function setCacheUser(userId: string): void {
  if (_userId !== null && _userId !== userId) _session += 1;
  _userId = userId;
}

let _session = 0;

/**
 * Changes at every sign-out and when someone else signs in, so late work can
 * tell its session is over.
 */
export function cacheSession(): number {
  return _session;
}

/**
 * Forget everything the signed-out user could read back, but keep the changes
 * that never reached the server. They stay theirs (`user_id`) and go out the
 * next time they sign in on this phone. With nothing waiting, and nothing on
 * its way in, the whole file goes.
 */
export async function clearCacheOnSignOut(userId: string): Promise<void> {
  _session += 1;
  const before = _enqueued;
  const db = lazyCacheSqliteLike();
  let waiting: unknown;
  try {
    waiting = await retryBusy(async () => {
      await db.runAsync('UPDATE pending_writes SET user_id = ? WHERE user_id IS NULL', [userId]);
      return db.getFirstAsync('SELECT id FROM pending_writes LIMIT 1');
    });
  } catch {
    // An unreadable file holds nothing worth keeping.
  }
  // The answer above may be older than a change written since.
  if (!waiting && _enqueuing === 0 && _enqueued === before) {
    await deleteCacheDatabase();
    return;
  }
  await wipeCachedQueries();
}

/** Delete the saved queries. If this fails, the next read does it first. */
export async function wipeCachedQueries(): Promise<void> {
  _wipeOwed = true;
  await retryBusy(() => settleWipe()).catch(() => undefined);
}

async function settleWipe(): Promise<void> {
  if (!_wipeOwed) return;
  await (await openCacheDatabase()).runAsync('DELETE FROM query_cache');
  _wipeOwed = false;
}

/** "database is locked" passes once the other statement is done. */
async function retryBusy<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (attempt === 2) throw err;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

/** Drop the signed-in user's queued writes, for an account that is gone. */
export async function discardQueuedWrites(): Promise<void> {
  const outbox = getCacheOutbox();
  for (const write of await outbox.list()) await outbox.drop(write.id);
}

/**
 * `SQLiteLike` shim that lazily opens the singleton on first call and
 * re-opens after `deleteCacheDatabase()`. Stable identity across deletes
 * is what lets the outbox factory return a long-lived `Outbox` even
 * though the underlying handle changes.
 *
 * The cast to `SQLiteLike` matches the existing pattern in
 * `sqlite-storage.ts` — `expo-sqlite`'s richer `SQLiteBindValue` typing
 * isn't reachable through our pure-Node-testable `SQLiteLike` interface,
 * but every call site only passes JSON-serialisable scalars.
 */
export function lazyCacheSqliteLike(): SQLiteLike {
  const openFor = async (sql: string): Promise<SQLiteLikeNative> => {
    if (sql.includes('query_cache')) await settleWipe();
    return openCacheDatabase();
  };
  return {
    async execAsync(sql) {
      const db = await openFor(sql);
      return (db as unknown as SQLiteLike).execAsync(sql);
    },
    async runAsync(sql, params) {
      const db = await openFor(sql);
      return (db as unknown as SQLiteLike).runAsync(sql, params);
    },
    async getFirstAsync(sql, params) {
      const db = await openFor(sql);
      return (db as unknown as SQLiteLike).getFirstAsync(sql, params);
    },
    async getAllAsync(sql, params) {
      const db = await openFor(sql);
      return (db as unknown as SQLiteLike).getAllAsync(sql, params);
    },
  };
}

let _outbox: Outbox | null = null;

/**
 * Shared outbox singleton, backed by the cache database. Migrations run
 * inside `openCacheDatabase()` so we pass `ensureMigrations: false` here.
 */
export function getCacheOutbox(): Outbox {
  if (_outbox) return _outbox;
  const outbox = createOutbox(lazyCacheSqliteLike(), {
    ensureMigrations: false,
    userId: () => _userId,
  });
  _outbox = {
    ...outbox,
    async enqueue(input) {
      _enqueuing += 1;
      try {
        return await outbox.enqueue(input);
      } finally {
        _enqueuing -= 1;
        _enqueued += 1;
      }
    },
  };
  return _outbox;
}

/** Reset the outbox singleton — used by tests and by `deleteCacheDatabase`. */
export function resetCacheOutboxForTest(): void {
  _outbox = null;
}
