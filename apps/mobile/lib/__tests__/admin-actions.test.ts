/**
 * Unit tests for the admin-section toast-summary formatters.
 *
 * Pure functions, no RN/Expo deps — runs clean in node:test. The
 * AdminSection component that consumes them is outside the mobile
 * coverage gate, so these tests are what keep the operator-facing
 * wording honest.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatJobEnqueued,
  formatVenueBackfill,
  formatSetlistRetry,
  formatCorpusFill,
  adminSpendNote,
  adminUserChangeError,
  adminUserCountRows,
  adminUserEmailLine,
  adminUserName,
  adminUserSpendLine,
  adminUserTitle,
  formatCountOfLimit,
  formatSpendOfCap,
  formatUsd,
  unapproveConfirmText,
  type AdminUserRow,
} from '../admin-actions.js';

describe('admin Users panel formatters', () => {
  const user = (over: Partial<AdminUserRow> = {}): AdminUserRow => ({
    name: 'Robin Park',
    email: 'robin@example.com',
    isSelf: false,
    isAdmin: false,
    exempt: false,
    spentTodayUsd: 0.42,
    capReachedToday: false,
    ...over,
  });

  it('formats dollars, reading bad amounts as zero', () => {
    assert.equal(formatUsd(0.416), '$0.42');
    assert.equal(formatUsd(2), '$2.00');
    assert.equal(formatUsd(-1), '$0.00');
    assert.equal(formatUsd(Number.NaN), '$0.00');
  });

  it('formats spend against the cap and a count against its limit', () => {
    assert.equal(formatSpendOfCap(0.42, 2), '$0.42 of $2.00');
    assert.equal(formatCountOfLimit(3, 5), '3 of 5');
  });

  it('builds the three count rows', () => {
    assert.deepEqual(
      adminUserCountRows({
        approvedUsers: 14,
        maxUsers: 100,
        counts: { gmail: { enabled: 12, limit: 100 }, spotify: { enabled: 3, limit: 5 } },
      }),
      [
        { label: 'Approved accounts', value: '14 of 100' },
        { label: 'Gmail import', value: '12 of 100' },
        { label: 'Spotify', value: '3 of 5' },
      ],
    );
  });

  it('says which day the spend is for and what the cap is', () => {
    assert.equal(
      adminSpendNote('2026-12-12', 2),
      'Spend is for 2026-12-12 (UTC), against a cap of $2.00 per account per day. The Gmail import and Spotify limits are set by Google and Spotify.',
    );
  });

  it('names an account by name, then email, then a placeholder', () => {
    assert.equal(adminUserName({ name: 'Robin Park', email: 'robin@example.com' }), 'Robin Park');
    assert.equal(adminUserName({ name: null, email: 'robin@example.com' }), 'robin@example.com');
    assert.equal(adminUserName({ name: null, email: null }), 'Unnamed account');
  });

  it('marks the signed-in admin and other admins in the title', () => {
    assert.equal(adminUserTitle(user()), 'Robin Park');
    assert.equal(adminUserTitle(user({ isSelf: true, isAdmin: true })), 'Robin Park (you) · admin');
    assert.equal(adminUserTitle(user({ isAdmin: true })), 'Robin Park · admin');
  });

  it('shows the email line only under a name', () => {
    assert.equal(adminUserEmailLine(user()), 'robin@example.com');
    assert.equal(adminUserEmailLine(user({ name: null })), null);
    assert.equal(adminUserEmailLine(user({ email: null })), null);
  });

  it('shows spend against the cap with the cap-reached and exempt markers', () => {
    assert.equal(adminUserSpendLine(user(), 2), '$0.42 of $2.00 today');
    assert.equal(
      adminUserSpendLine(user({ spentTodayUsd: 2.01, capReachedToday: true }), 2),
      '$2.01 of $2.00 today · Cap reached',
    );
    assert.equal(
      adminUserSpendLine(user({ spentTodayUsd: 3.5, exempt: true }), 2),
      '$3.50 of $2.00 today · Not capped',
    );
  });

  it('uses the server message for a failed change, with a fallback', () => {
    assert.equal(
      adminUserChangeError(
        new Error('Spotify is at its limit of 5 users. Turn it off for someone else first.'),
      ),
      'Spotify is at its limit of 5 users. Turn it off for someone else first.',
    );
    assert.equal(adminUserChangeError(new Error('')), 'Could not save the change.');
    assert.equal(adminUserChangeError('boom'), 'Could not save the change.');
  });

  it('explains what un-approving does', () => {
    assert.equal(
      unapproveConfirmText('Robin Park'),
      'Robin Park is signed out on their next request. Nothing is deleted.',
    );
  });
});

describe('formatJobEnqueued', () => {
  it('reports a fresh enqueue when a job id is returned', () => {
    assert.equal(
      formatJobEnqueued('job-abc'),
      'Job enqueued — it runs in the background',
    );
  });

  it('reports a dedup when the server returns a null job id', () => {
    assert.equal(
      formatJobEnqueued(null),
      'Already queued — no new job was created',
    );
  });

  it('treats an undefined job id as a dedup', () => {
    assert.equal(
      formatJobEnqueued(undefined),
      'Already queued — no new job was created',
    );
  });
});

describe('formatVenueBackfill', () => {
  it('reports the empty case when nothing needed backfilling', () => {
    assert.equal(
      formatVenueBackfill('Geocoded', 0, 0, 0),
      'Nothing to backfill — every venue is already complete',
    );
  });

  it('omits the failed segment when there were no failures', () => {
    assert.equal(
      formatVenueBackfill('Geocoded', 12, 0, 12),
      'Geocoded 12 · 12 total',
    );
  });

  it('includes the failed segment when some rows failed', () => {
    assert.equal(
      formatVenueBackfill('Matched', 8, 2, 10),
      'Matched 8 · 2 failed · 10 total',
    );
  });
});

describe('formatSetlistRetry', () => {
  it('reports the empty case even when a retry job started', () => {
    assert.equal(
      formatSetlistRetry(0, 'job-1'),
      'No new shows needed queueing · retry job started',
    );
  });

  it('uses the singular noun for a single queued show', () => {
    assert.equal(
      formatSetlistRetry(1, 'job-1'),
      'Queued 1 show · retry job started',
    );
  });

  it('uses the plural noun and omits the job suffix when no job id', () => {
    assert.equal(formatSetlistRetry(5, null), 'Queued 5 shows');
  });
});

describe('formatCorpusFill', () => {
  it('reports a plain enqueue when the performer has an MBID', () => {
    assert.equal(
      formatCorpusFill('Phoebe Bridgers', true),
      'Corpus fill enqueued for Phoebe Bridgers',
    );
  });

  it('warns about the short-circuit when the performer has no MBID', () => {
    assert.equal(
      formatCorpusFill('The Local Opener', false),
      'Corpus fill enqueued for The Local Opener — no MBID on file, the job will short-circuit',
    );
  });
});
