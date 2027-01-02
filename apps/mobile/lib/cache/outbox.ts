/**
 * Pending-write outbox.
 *
 * Backs the optimistic mutation flow in `lib/mutations/`: every mutation
 * persists a `pending_writes` row before the network call so the change
 * survives a crash, kill, or offline restart. On success the row is
 * dropped; on failure it sticks around with an incremented attempt
 * counter for the next retry sweep. `outbox-order.ts` keeps writes to the
 * same record in order.
 *
 * The schema is owned by `cache/schema.ts` (v2 to v4 migrations). This module
 * is a thin SQL adapter over the table — pure logic, expo-sqlite is
 * imported only via the lazy default opener so tests can pass their
 * own `SQLiteLike` in.
 */

import { adaptDatabase, type SQLiteLike } from './sqlite-adapter';
import { applyMigrations } from './schema';

/** What kind of mutation this row represents. */
export type PendingMutation =
  | 'shows.create'
  | 'shows.update'
  | 'shows.delete'
  | 'shows.updateState'
  | 'shows.setSetlist'
  | 'shows.setNotes'
  | 'shows.setPlan'
  | 'shows.setAttendance'
  | 'shows.addMemory'
  | 'shows.setTicketStatus'
  | 'venues.follow'
  | 'venues.unfollow'
  | 'venues.rename'
  | 'venues.resetName'
  | 'performers.follow'
  | 'performers.unfollow'
  | 'preferences.update'
  | 'preferences.addRegion'
  | 'preferences.removeRegion'
  | 'preferences.toggleRegion'
  | 'spotify.createHypePlaylist'
  | 'spotify.createHeardPlaylist'
  | 'appleMusic.createPlaylist'
  | 'discover.watchlist'
  | 'discover.unwatchlist';

export interface PendingWrite {
  id: string;
  mutation: PendingMutation;
  /** Arbitrary JSON-serialisable payload — the tRPC input. */
  payload: unknown;
  createdAt: number;
  attempts: number;
  lastError: string | null;
  /** The server turned it down. Only a manual retry sends it again. */
  refused?: boolean;
  /** Passes that ended in a server error (a 500). */
  serverErrors?: number;
}

interface PendingWriteRow {
  id: string;
  mutation: string;
  payload: string;
  created_at: number;
  attempts: number;
  last_error: string | null;
  refused?: number;
  server_errors?: number;
}

export interface Outbox {
  enqueue(input: { id?: string; mutation: PendingMutation; payload: unknown }): Promise<PendingWrite>;
  list(): Promise<PendingWrite[]>;
  get(id: string): Promise<PendingWrite | null>;
  drop(id: string): Promise<void>;
  /**
   * Mark a row as failed. Increments attempts and records the error.
   * `serverError` also counts towards giving up on it.
   */
  recordFailure(id: string, error: string, opts?: { serverError?: boolean }): Promise<void>;
  /** `recordFailure` for a write the server turned down. */
  markRefused(id: string, error: string): Promise<void>;
  /** Useful for tests + a future "Clear pending writes" action. */
  clear(): Promise<void>;
}

let _idCounter = 0;
function genId(): string {
  // Encoded `${ts}-${random}-${counter}` so two writes in the same ms
  // across process restarts can't collide (the counter alone resets to
  // zero on cold start). Rows are read back in insertion order (`rowid`),
  // so neither the suffix nor a clock change affects dequeue order.
  _idCounter += 1;
  const random = Math.floor(Math.random() * 0xffffff)
    .toString(36)
    .padStart(4, '0');
  return `pw-${Date.now().toString(36)}-${random}-${_idCounter.toString(36)}`;
}

/** Reset the in-process id counter. Tests only. */
export function __resetOutboxIdCounterForTest(): void {
  _idCounter = 0;
}

let _nowFn: () => number = Date.now;
/** Override the clock used for `created_at`. Tests only. */
export function __setOutboxClockForTest(fn: () => number): void {
  _nowFn = fn;
}

function rowToWrite(row: PendingWriteRow): PendingWrite {
  let payload: unknown;
  try {
    payload = JSON.parse(row.payload);
  } catch {
    payload = null;
  }
  return {
    id: row.id,
    mutation: row.mutation as PendingMutation,
    payload,
    createdAt: row.created_at,
    attempts: row.attempts,
    lastError: row.last_error,
    refused: Boolean(row.refused),
    serverErrors: row.server_errors ?? 0,
  };
}

/**
 * Wrap a `SQLiteLike` handle in the outbox API. Caller is responsible
 * for ensuring `applyMigrations` has been run; pass `ensureMigrations`
 * to have it done lazily on first call.
 */
export function createOutbox(
  db: SQLiteLike,
  opts: {
    ensureMigrations?: boolean;
    /**
     * The signed-in user. New rows are theirs, and only their rows (and rows
     * from before rows had an owner) can be read back.
     */
    userId?: () => string | null;
  } = {},
): Outbox {
  const owner = opts.userId ?? (() => null);
  /** The last row being written. Row order says which change is older. */
  let inserting: Promise<unknown> = Promise.resolve();
  let migrationsReady: Promise<unknown> | null = opts.ensureMigrations
    ? null
    : Promise.resolve();
  async function ready(): Promise<void> {
    if (migrationsReady) {
      await migrationsReady;
      return;
    }
    migrationsReady = applyMigrations(db);
    await migrationsReady;
  }

  return {
    async enqueue({ id, mutation, payload }) {
      // Read before anything is awaited: it belongs to whoever made the change,
      // even if someone else has signed in by the time it is written.
      const userId = owner();
      await ready();
      const row: PendingWrite = {
        id: id ?? genId(),
        mutation,
        payload,
        createdAt: _nowFn(),
        attempts: 0,
        lastError: null,
      };
      // iOS may finish two statements in either order, so one at a time.
      const insert = inserting.then(() =>
        db.runAsync(
          `INSERT INTO pending_writes (id, mutation, payload, created_at, attempts, last_error, user_id)
         VALUES (?, ?, ?, ?, 0, NULL, ?)`,
          [row.id, row.mutation, JSON.stringify(row.payload), row.createdAt, userId],
        ),
      );
      inserting = insert.catch(() => undefined);
      await insert;
      return row;
    },
    async list() {
      await ready();
      const rows = await db.getAllAsync<PendingWriteRow>(
        `SELECT id, mutation, payload, created_at, attempts, last_error, refused, server_errors
         FROM pending_writes
         WHERE user_id IS NULL OR user_id = ?
         ORDER BY rowid ASC`,
        [owner()],
      );
      return rows.map(rowToWrite);
    },
    async get(id) {
      await ready();
      const row = await db.getFirstAsync<PendingWriteRow>(
        `SELECT id, mutation, payload, created_at, attempts, last_error, refused, server_errors
         FROM pending_writes WHERE id = ? AND (user_id IS NULL OR user_id = ?)`,
        [id, owner()],
      );
      return row ? rowToWrite(row) : null;
    },
    async drop(id) {
      await ready();
      await db.runAsync('DELETE FROM pending_writes WHERE id = ?', [id]);
    },
    async recordFailure(id, error, { serverError = false } = {}) {
      await ready();
      await db.runAsync(
        `UPDATE pending_writes
         SET attempts = attempts + 1, last_error = ?, server_errors = server_errors + ?
         WHERE id = ?`,
        [error.slice(0, 1000), serverError ? 1 : 0, id],
      );
    },
    async markRefused(id, error) {
      await ready();
      await db.runAsync(
        `UPDATE pending_writes
         SET attempts = attempts + 1, last_error = ?, refused = 1
         WHERE id = ?`,
        [error.slice(0, 1000), id],
      );
    },
    async clear() {
      await ready();
      await db.runAsync('DELETE FROM pending_writes');
    },
  };
}

// Re-export types/utilities consumed by mutations + tests.
export { adaptDatabase };
export type { SQLiteLike };
