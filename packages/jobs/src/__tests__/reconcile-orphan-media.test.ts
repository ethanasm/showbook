import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyMediaObjects } from '../reconcile-orphan-media';

const NOW = new Date('2026-12-11T12:00:00Z');
const OLD = new Date('2026-12-01T00:00:00Z');
const RECENT = new Date('2026-12-11T11:00:00Z');
const U = '11111111-1111-4111-8111-111111111111';
const S = '22222222-2222-4222-8222-222222222222';
const A = '33333333-3333-4333-8333-333333333333';
const key = (kind: 'photos' | 'videos', name: string) =>
  `showbook/${U}/shows/${S}/${kind}/${A}/${name}`;

test('classifyMediaObjects: only old, unreferenced, unqueued media keys are orphans', () => {
  const result = classifyMediaObjects({
    objects: [
      { key: key('photos', 'display.webp'), lastModified: OLD }, // referenced
      { key: key('photos', 'thumb.webp'), lastModified: OLD }, // orphan
      { key: key('videos', 'source.mp4'), lastModified: OLD }, // already queued
      { key: key('photos', 'new.webp'), lastModified: RECENT }, // too new
      { key: 'showbook/backups/db.sql.gz', lastModified: OLD }, // not a media key
    ],
    referenced: new Set([key('photos', 'display.webp')]),
    queued: new Set([key('videos', 'source.mp4')]),
    now: NOW,
    minAgeMs: 24 * 60 * 60 * 1000,
  });

  assert.deepEqual(result.orphans, [key('photos', 'thumb.webp')]);
  assert.equal(result.listed, 5);
  assert.equal(result.referenced, 1);
  assert.equal(result.alreadyQueued, 1);
  assert.equal(result.tooRecent, 1);
  assert.equal(result.notMedia, 1);
});

test('classifyMediaObjects: an object with no timestamp is treated as too recent', () => {
  const result = classifyMediaObjects({
    objects: [{ key: key('photos', 'x.webp'), lastModified: null }],
    referenced: new Set(),
    queued: new Set(),
    now: NOW,
    minAgeMs: 0,
  });
  assert.deepEqual(result.orphans, []);
  assert.equal(result.tooRecent, 1);
});
