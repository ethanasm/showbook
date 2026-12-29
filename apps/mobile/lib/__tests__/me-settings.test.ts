import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_GROUPS,
  formatRelative,
  groupAdminActions,
  integrationStatus,
  isBuiltInIntegration,
  pendingDetail,
  pendingLabel,
  profileInitials,
  profileSubtitle,
  regionCounter,
  regionDetail,
  regionSummary,
  syncDetail,
  settingsRowAccessibilityLabel,
} from '../me-settings';

const connected = { status: 'connected' as const, displayName: 'ethan' };

describe('integrationStatus', () => {
  it('returns null for built-in rows, which show a tag', () => {
    for (const id of ['ticketmaster', 'google-places', 'wikidata'] as const) {
      assert.equal(integrationStatus(id, connected), null);
      assert.equal(isBuiltInIntegration(id), true);
    }
    assert.equal(isBuiltInIntegration('gmail'), false);
  });

  it('labels Gmail as a one-time import', () => {
    assert.equal(integrationStatus('gmail', { status: 'disconnected' }), 'One-time import');
  });

  it('follows the Apple Music connection, which has no account name', () => {
    assert.equal(
      integrationStatus('apple-music', { status: 'connected', displayName: null }),
      'Connected',
    );
  });

  it('follows the Spotify connection', () => {
    assert.equal(integrationStatus('spotify', { status: 'loading' }), 'Checking…');
    assert.equal(integrationStatus('spotify', { status: 'disconnected' }), 'Not connected');
    assert.equal(integrationStatus('spotify', connected), 'Connected as ethan');
    assert.equal(
      integrationStatus('spotify', { status: 'connected', displayName: null }),
      'Connected',
    );
  });
});

describe('region copy', () => {
  it('summarises none, one and several regions', () => {
    assert.equal(regionSummary([]), 'Tap to add your first region');
    assert.equal(regionSummary([{ cityName: 'Oakland', radiusMiles: 25 }]), 'Oakland · 25mi');
    assert.equal(
      regionSummary([
        { cityName: 'Oakland', radiusMiles: 25 },
        { cityName: 'Austin', radiusMiles: 40 },
        { cityName: 'Boston', radiusMiles: 10 },
      ]),
      'Oakland · 25mi · +2 more',
    );
  });

  it('counts against the cap', () => {
    assert.equal(regionCounter(3, 5), '3 of 5 regions');
  });

  it('describes active and paused regions', () => {
    assert.equal(regionDetail({ radiusMiles: 40, active: true }), 'Within 40 miles');
    assert.equal(regionDetail({ radiusMiles: 25, active: false }), 'Paused · within 25 miles');
  });
});

describe('sync copy', () => {
  it('labels the pending count', () => {
    assert.equal(pendingLabel(0), 'No changes pending');
    assert.equal(pendingLabel(1), '1 change pending');
    assert.equal(pendingLabel(4), '4 changes pending');
    assert.equal(pendingDetail(0, false), 'All caught up');
    assert.equal(pendingDetail(2, false), 'Tap to review or retry');
    assert.equal(pendingDetail(2, true), 'Syncing now…');
  });

  it('formats relative time', () => {
    const now = 10 * 86_400_000;
    assert.equal(formatRelative(now + 5, now), 'just now');
    assert.equal(formatRelative(Number.NaN, now), 'just now');
    assert.equal(formatRelative(now - 30_000, now), 'just now');
    assert.equal(formatRelative(now - 5 * 60_000, now), '5m ago');
    assert.equal(formatRelative(now - 3 * 3_600_000, now), '3h ago');
    assert.equal(formatRelative(now - 2 * 86_400_000, now), '2d ago');
  });

  it('describes the last cache sync', () => {
    const now = 1_000_000_000;
    assert.equal(syncDetail(false, now, now), 'Connect to a network to sync');
    assert.equal(syncDetail(true, null, now), 'Never synced');
    assert.equal(syncDetail(true, now - 120_000, now), 'Last synced 2m ago');
    assert.match(syncDetail(true, Date.now() - 1), /^Last synced /);
  });
});

describe('profile copy', () => {
  it('takes initials from the name, then the email', () => {
    assert.equal(profileInitials({ name: 'Ethan Smith', email: 'e@x.com' }), 'ES');
    assert.equal(profileInitials({ name: 'ethan', email: null }), 'E');
    assert.equal(profileInitials({ name: '  ', email: 'zed@x.com' }), 'Z');
    assert.equal(profileInitials({ name: null, email: null }), '?');
    assert.equal(profileInitials(null), '?');
  });

  it('says who is signed in', () => {
    assert.equal(profileSubtitle('a@b.com'), 'Signed in as a@b.com');
    assert.equal(profileSubtitle(null), 'Signed in');
  });
});

describe('groupAdminActions', () => {
  const all = ADMIN_GROUPS.flatMap((g) => g.ids).map((id) => ({ id }));

  it('groups every admin job like the web page', () => {
    const groups = groupAdminActions([...all].reverse());
    assert.deepEqual(
      groups.map((g) => g.title),
      ['Venue maintenance', 'Performer enrichment', 'Setlist corpus'],
    );
    assert.deepEqual(
      groups[2]!.actions.map((a) => a.id),
      ['corpus-fill', 'corpus-refresh'],
    );
    assert.equal(groups.reduce((n, g) => n + g.actions.length, 0), 10);
  });

  it('keeps an ungrouped job in Other and drops empty groups', () => {
    const groups = groupAdminActions([{ id: 'corpus-fill' }, { id: 'brand-new' }]);
    assert.deepEqual(groups.map((g) => g.title), ['Setlist corpus', 'Other']);
    assert.deepEqual(groups[1]!.actions, [{ id: 'brand-new' }]);
  });
});

describe('settingsRowAccessibilityLabel', () => {
  it('reads the label, then the value and detail', () => {
    assert.equal(settingsRowAccessibilityLabel('Spotify', 'Connected'), 'Spotify, Connected');
    assert.equal(
      settingsRowAccessibilityLabel('3 pending changes', null, 'Waiting for a connection'),
      '3 pending changes, Waiting for a connection',
    );
  });

  it('flattens a two-line detail and skips empty parts', () => {
    assert.equal(
      settingsRowAccessibilityLabel('Regions', '', 'Oakland, 25 mi\nPowers Discover'),
      'Regions, Oakland, 25 mi, Powers Discover',
    );
    assert.equal(settingsRowAccessibilityLabel('Venues'), 'Venues');
  });
});
