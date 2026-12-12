/**
 * Integration test for reconcileOrphanMedia, the one-time pass that finds
 * media objects left in storage by deletes from before migration 0065 and
 * queues them in media_blob_deletions. Runs with MEDIA_STORAGE_MODE=local
 * so listing and deleting go through the filesystem backend.
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, stat, utimes, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { db, users, shows, venues, mediaAssets, mediaBlobDeletions, sql } from '@showbook/db';
import { like, eq } from 'drizzle-orm';
import { reconcileOrphanMedia } from '../reconcile-orphan-media';
import { runPruneOrphanMedia } from '../prune-orphan-media';

const PREFIX = 'eeb0c2b0';
const USER = `${PREFIX}-1111-4111-8111-111111111111`;
const VENUE = `${PREFIX}-aaaa-4aaa-8aaa-aaaaaaaaaaa1`;
const SHOW = `${PREFIX}-dddd-4ddd-8ddd-dddddddddd01`;
const LIVE_ASSET = `${PREFIX}-f000-4f00-8f00-f00000000001`;
const GONE_ASSET = `${PREFIX}-f000-4f00-8f00-f00000000002`;
const NEW_ASSET = `${PREFIX}-f000-4f00-8f00-f00000000003`;
const LOCAL_ROOT = path.join(os.tmpdir(), `showbook-reconcile-orphan-media-${PREFIX}`);

const keyFor = (assetId: string, name: string) =>
  `showbook/${USER}/shows/${SHOW}/photos/${assetId}/${name}.webp`;

async function writeBlob(key: string, mtime?: Date): Promise<string> {
  const full = path.join(LOCAL_ROOT, key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, 'fixture-bytes');
  if (mtime) await utimes(full, mtime, mtime);
  return full;
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function queued(): Promise<string[]> {
  const rows = await db
    .select({ key: mediaBlobDeletions.key })
    .from(mediaBlobDeletions)
    .where(like(mediaBlobDeletions.key, `showbook/${PREFIX}%`));
  return rows.map((r) => r.key).sort();
}

async function cleanup(): Promise<void> {
  const p = `${PREFIX}%`;
  await db.delete(mediaAssets).where(like(sql`${mediaAssets.id}::text`, p));
  await db.delete(shows).where(like(sql`${shows.id}::text`, p));
  await db.delete(venues).where(like(sql`${venues.id}::text`, p));
  await db.delete(users).where(like(users.id, p));
  await db.delete(mediaBlobDeletions).where(like(mediaBlobDeletions.key, `showbook/${p}`));
  await rm(LOCAL_ROOT, { recursive: true, force: true });
}

describe('reconcileOrphanMedia', () => {
  before(async () => {
    process.env.MEDIA_STORAGE_MODE = 'local';
    process.env.MEDIA_LOCAL_UPLOAD_ROOT = LOCAL_ROOT;
    await cleanup();
  });
  after(cleanup);
  beforeEach(cleanup);

  it('reports orphans on a dry run, queues them with apply, and the sweep deletes them', async () => {
    await db.transaction(async (tx) => {
      await tx.insert(users).values({ id: USER, name: 'R', email: 'r@test.local' });
      await tx.insert(venues).values({ id: VENUE, name: 'Hall', city: 'NYC', country: 'US' });
      await tx.insert(shows).values({
        id: SHOW, userId: USER, venueId: VENUE, kind: 'concert', state: 'past', date: '2020-01-01',
      });
      await tx.insert(mediaAssets).values({
        id: LIVE_ASSET,
        userId: USER,
        showId: SHOW,
        mediaType: 'photo',
        status: 'ready',
        storageKey: `showbook/${USER}/shows/${SHOW}/photos/${LIVE_ASSET}`,
        mimeType: 'image/webp',
        bytes: 13,
        variants: {
          display: { key: keyFor(LIVE_ASSET, 'display'), mimeType: 'image/webp', bytes: 13 },
        },
        sortOrder: 0,
      });
    });

    const old = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const livePath = await writeBlob(keyFor(LIVE_ASSET, 'display'), old);
    // Left behind by a delete from before the trigger existed: no row.
    const gonePath = await writeBlob(keyFor(GONE_ASSET, 'display'), old);
    const goneThumbPath = await writeBlob(keyFor(GONE_ASSET, 'thumb'), old);
    // No row either, but written an hour ago: could be mid-upload, leave it.
    const newPath = await writeBlob(keyFor(NEW_ASSET, 'display'));

    const dry = await reconcileOrphanMedia({ apply: false, prefix: `showbook/${USER}/` });
    assert.equal(dry.orphans.length, 2);
    assert.equal(dry.tooRecent, 1);
    assert.equal(dry.enqueued, 0);
    assert.deepEqual(await queued(), [], 'dry run queues nothing');

    const applied = await reconcileOrphanMedia({ apply: true, prefix: `showbook/${USER}/` });
    assert.equal(applied.enqueued, 2);
    assert.deepEqual(await queued(), [keyFor(GONE_ASSET, 'display'), keyFor(GONE_ASSET, 'thumb')].sort());

    await runPruneOrphanMedia();
    assert.equal(await exists(gonePath), false, 'orphan display deleted');
    assert.equal(await exists(goneThumbPath), false, 'orphan thumb deleted');
    assert.equal(await exists(livePath), true, 'referenced file kept');
    assert.equal(await exists(newPath), true, 'recent file kept');

    const live = await db.select().from(mediaAssets).where(eq(mediaAssets.id, LIVE_ASSET));
    assert.equal(live.length, 1);
  });
});
