#!/usr/bin/env tsx
/**
 * One-time cleanup of media objects orphaned before migration 0065
 * (deleted accounts and shows whose photos and videos stayed in R2).
 *
 * Dry run by default: lists the bucket, compares it with every key
 * media_assets references, and prints what it found. With --apply it
 * queues the orphans in media_blob_deletions; the next prune/nightly run
 * (02:00 ET) deletes them. Safe to re-run.
 *
 * Usage (prod, from the repo root on the host):
 *
 *   pnpm prod:tools pnpm --filter @showbook/jobs reconcile-orphan-media
 *   # check the counts and sample keys, then:
 *   pnpm prod:tools pnpm --filter @showbook/jobs reconcile-orphan-media --apply
 *
 * (The prod web image is Next's standalone output with no pnpm; prod:tools
 * runs this in a full-workspace container against the prod DB.)
 *
 * Objects modified in the last 24 hours are never touched (could be an
 * upload in flight). Only keys shaped like
 * showbook/<user>/shows/<show>/(photos|videos)/<asset>/<file> are
 * considered.
 */

import { flushObservability, logger } from '@showbook/observability';
import { pgClient } from '@showbook/db';
import { reconcileOrphanMedia } from '../src/reconcile-orphan-media';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const result = await reconcileOrphanMedia({ apply });
  const { orphans, ...rest } = result;
  logger.info(
    { event: 'media.reconcile.cli', ...rest, orphans: orphans.length },
    apply
      ? `Queued ${result.enqueued} orphaned object(s); prune/nightly deletes them at 02:00 ET`
      : `Dry run: ${orphans.length} orphaned object(s) found. Re-run with --apply to queue them`,
  );
}

main()
  .then(async () => {
    await flushObservability();
    await pgClient.end();
    process.exit(0);
  })
  .catch(async (err) => {
    logger.error({ err, event: 'media.reconcile.failed' }, 'reconcile-orphan-media failed');
    await flushObservability();
    process.exit(1);
  });
