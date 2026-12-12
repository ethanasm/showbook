import { db, mediaAssets, mediaBlobDeletions } from '@showbook/db';
import { and, asc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { deleteMediaObject } from '@showbook/api';
import { child } from '@showbook/observability';

const log = child({ component: 'jobs.prune-orphan-media' });

export type PruneOrphanMediaResult = {
  /** Terminal media_assets rows found (failed, or pending past grace). */
  scanned: number;
  rowsDeleted: number;
  /** Queued storage keys deleted this run, from any source. */
  objectsDeleted: number;
  objectDeleteFailures: number;
};

/**
 * Two steps:
 *
 * 1. Drop terminal-but-stuck media_assets rows:
 *    - `status = 'failed'`: known-dead from completeUpload's oversize
 *      guard; its inline R2 cleanup is best-effort.
 *    - `status = 'pending'` older than 24h: the client got an upload URL
 *      but never called completeUpload (app backgrounded, force-quit).
 *
 * 2. Drain `media_blob_deletions`. The AFTER DELETE trigger on
 *    media_assets (migration 0065) queues the variant keys of every row
 *    that goes away, including the ones step 1 just deleted and the
 *    cascades from deleting a show or an account. A key leaves the queue
 *    only once its delete succeeds (a missing object counts as success);
 *    a failure bumps `attempts`, logs `prune.orphan_media.delete_failed`
 *    and is retried next run.
 *
 * Keys queued for media.delete were already deleted inline, so draining
 * them is a cheap no-op delete.
 */
const PENDING_GRACE_MS = 24 * 60 * 60 * 1000;
/** Keys per drain query; the loop runs until the queue is empty or MAX_KEYS_PER_RUN. */
const DRAIN_BATCH = 200;
const MAX_KEYS_PER_RUN = 10_000;

export async function runPruneOrphanMedia(): Promise<PruneOrphanMediaResult> {
  const cutoff = new Date(Date.now() - PENDING_GRACE_MS);

  const deletedRows = await db
    .delete(mediaAssets)
    .where(
      or(
        eq(mediaAssets.status, 'failed'),
        and(eq(mediaAssets.status, 'pending'), lt(mediaAssets.createdAt, cutoff)),
      ),
    )
    .returning({ id: mediaAssets.id });

  const { objectsDeleted, objectDeleteFailures } = await drainBlobDeletions();

  return {
    scanned: deletedRows.length,
    rowsDeleted: deletedRows.length,
    objectsDeleted,
    objectDeleteFailures,
  };
}

async function drainBlobDeletions(): Promise<{
  objectsDeleted: number;
  objectDeleteFailures: number;
}> {
  let objectsDeleted = 0;
  let objectDeleteFailures = 0;
  // Keys that failed this run are skipped by later batches, so a stuck
  // key can't make the loop spin on it.
  const runStart = new Date();

  for (let seen = 0; seen < MAX_KEYS_PER_RUN; ) {
    const batch = await db
      .select({ key: mediaBlobDeletions.key })
      .from(mediaBlobDeletions)
      .where(
        or(
          sql`${mediaBlobDeletions.lastAttemptAt} IS NULL`,
          lt(mediaBlobDeletions.lastAttemptAt, runStart),
        ),
      )
      .orderBy(asc(mediaBlobDeletions.enqueuedAt))
      .limit(DRAIN_BATCH);
    if (batch.length === 0) break;
    seen += batch.length;

    const keys = batch.map((b) => b.key);
    const results = await Promise.allSettled(keys.map((key) => deleteMediaObject(key)));

    const done: string[] = [];
    const failed: string[] = [];
    results.forEach((r, i) => {
      const key = keys[i]!;
      if (r.status === 'fulfilled') {
        done.push(key);
      } else {
        failed.push(key);
        log.warn(
          { event: 'prune.orphan_media.delete_failed', key, err: r.reason },
          'Object delete failed; will retry next run',
        );
      }
    });

    if (done.length > 0) {
      await db.delete(mediaBlobDeletions).where(inArray(mediaBlobDeletions.key, done));
    }
    if (failed.length > 0) {
      await db
        .update(mediaBlobDeletions)
        .set({
          attempts: sql`${mediaBlobDeletions.attempts} + 1`,
          lastAttemptAt: new Date(),
        })
        .where(inArray(mediaBlobDeletions.key, failed));
    }
    objectsDeleted += done.length;
    objectDeleteFailures += failed.length;
  }

  return { objectsDeleted, objectDeleteFailures };
}
