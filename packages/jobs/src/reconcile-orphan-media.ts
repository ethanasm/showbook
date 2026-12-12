import { db, mediaBlobDeletions, sql } from '@showbook/db';
import { listMediaObjects } from '@showbook/api';
import { child } from '@showbook/observability';

const log = child({ component: 'jobs.reconcile-orphan-media' });

/**
 * One-time pass for media objects orphaned before migration 0065.
 *
 * Until that migration, deleting an account or a show cascaded away the
 * media_assets rows but left their objects in storage, with nothing
 * pointing at them. This lists the bucket, compares it with every key
 * media_assets still references, and (with `apply`) queues the rest in
 * media_blob_deletions for the prune/nightly orphan-media phase to
 * delete. Safe to re-run: queued keys are skipped and inserts ignore
 * conflicts.
 *
 * The bucket is listed BEFORE the database is read. Uploads create their
 * media_assets row before any bytes are written, so an object that shows
 * up in the listing either has its row by the time we read, or never
 * will. The age floor is a second guard for anything in flight.
 */

/** `showbook/<user>/shows/<show>/(photos|videos)/<asset>/<file>`, as built in routers/media.ts. */
const MEDIA_KEY_RE = /^showbook\/[^/]+\/shows\/[^/]+\/(?:photos|videos)\/[^/]+\/[^/]+$/;
const DEFAULT_MIN_AGE_MS = 24 * 60 * 60 * 1000;
const INSERT_CHUNK = 500;
const SAMPLE_SIZE = 10;

export type StoredObject = { key: string; lastModified: Date | null };

export type Classification = {
  listed: number;
  referenced: number;
  alreadyQueued: number;
  tooRecent: number;
  notMedia: number;
  orphans: string[];
};

export function classifyMediaObjects(input: {
  objects: StoredObject[];
  referenced: Set<string>;
  queued: Set<string>;
  now: Date;
  minAgeMs: number;
}): Classification {
  const cutoff = input.now.getTime() - input.minAgeMs;
  const out: Classification = {
    listed: input.objects.length,
    referenced: 0,
    alreadyQueued: 0,
    tooRecent: 0,
    notMedia: 0,
    orphans: [],
  };
  for (const obj of input.objects) {
    if (!MEDIA_KEY_RE.test(obj.key)) out.notMedia += 1;
    else if (input.referenced.has(obj.key)) out.referenced += 1;
    else if (input.queued.has(obj.key)) out.alreadyQueued += 1;
    else if (!obj.lastModified || obj.lastModified.getTime() > cutoff) out.tooRecent += 1;
    else out.orphans.push(obj.key);
  }
  return out;
}

export type ReconcileResult = Classification & {
  enqueued: number;
  sample: string[];
};

export async function reconcileOrphanMedia(opts: {
  apply: boolean;
  prefix?: string;
  minAgeMs?: number;
}): Promise<ReconcileResult> {
  const prefix = opts.prefix ?? 'showbook/';
  const now = new Date();

  const objects: StoredObject[] = [];
  for await (const obj of listMediaObjects(prefix)) objects.push(obj);

  const refRows = await db.execute<{ key: string }>(sql`
    SELECT DISTINCT v.value->>'key' AS key
    FROM media_assets a, jsonb_each(a.variants) AS v
    WHERE jsonb_typeof(a.variants) = 'object'
      AND jsonb_typeof(v.value) = 'object'
      AND v.value->>'key' IS NOT NULL
    UNION
    SELECT storage_key FROM media_assets
  `);
  const queuedRows = await db.select({ key: mediaBlobDeletions.key }).from(mediaBlobDeletions);

  const result = classifyMediaObjects({
    objects,
    referenced: new Set(refRows.map((r) => r.key)),
    queued: new Set(queuedRows.map((r) => r.key)),
    now,
    minAgeMs: opts.minAgeMs ?? DEFAULT_MIN_AGE_MS,
  });

  let enqueued = 0;
  if (opts.apply) {
    for (let i = 0; i < result.orphans.length; i += INSERT_CHUNK) {
      const chunk = result.orphans.slice(i, i + INSERT_CHUNK);
      const inserted = await db
        .insert(mediaBlobDeletions)
        .values(chunk.map((key) => ({ key })))
        .onConflictDoNothing()
        .returning({ key: mediaBlobDeletions.key });
      enqueued += inserted.length;
    }
  }

  const { orphans, ...counts } = result;
  log.info(
    { event: 'media.reconcile.summary', apply: opts.apply, prefix, ...counts, orphans: orphans.length, enqueued },
    opts.apply ? 'Queued orphaned media objects for deletion' : 'Dry run: orphaned media objects found',
  );

  return { ...result, enqueued, sample: orphans.slice(0, SAMPLE_SIZE) };
}
