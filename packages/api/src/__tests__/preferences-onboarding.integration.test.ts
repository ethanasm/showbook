/**
 * preferences.completeOnboarding against a real database. The fake-db
 * unit tests can't see driver-level failures (a raw `sql` template with
 * a Date param throws inside postgres-js), so this runs the real query.
 *
 * Run with:
 *   DATABASE_URL=postgresql://showbook:showbook_dev@localhost:5433/showbook_e2e \
 *     pnpm --filter @showbook/api exec node --import tsx --test \
 *     src/__tests__/preferences-onboarding.integration.test.ts
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { callerFor, cleanupByPrefix, createTestUser } from './_test-helpers';

const PREFIX = 'aacc6300';
const FRESH = `${PREFIX}-fresh`;
const EXISTING = `${PREFIX}-existing`;

describe('preferences.completeOnboarding', () => {
  before(async () => {
    await cleanupByPrefix(PREFIX);
    await createTestUser(FRESH);
    await createTestUser(EXISTING);
  });

  after(async () => {
    await cleanupByPrefix(PREFIX);
  });

  it('creates the preferences row when none exists', async () => {
    const prefs = await callerFor(FRESH).preferences.completeOnboarding();
    assert.ok(prefs?.completedOnboardingAt instanceof Date);
    const { preferences } = await callerFor(FRESH).preferences.get();
    assert.equal(
      preferences?.completedOnboardingAt?.getTime(),
      prefs.completedOnboardingAt.getTime(),
    );
  });

  it('keeps the first timestamp on repeat calls', async () => {
    // get() creates a default row, so this exercises the update path.
    await callerFor(EXISTING).preferences.get();
    const first = await callerFor(EXISTING).preferences.completeOnboarding();
    await new Promise((r) => setTimeout(r, 20));
    const second = await callerFor(EXISTING).preferences.completeOnboarding();
    assert.ok(first?.completedOnboardingAt);
    assert.equal(
      second?.completedOnboardingAt?.getTime(),
      first.completedOnboardingAt.getTime(),
    );
  });
});
