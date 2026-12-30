import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_GROUPS,
  SPOILER_OPTIONS,
  assistantsDetail,
  formatRelative,
  groupAdminActions,
  musicServiceDetail,
  offlineCopyDetail,
  profileInitials,
  profileSubtitle,
  signOutMessage,
  regionDetail,
  settingsRowAccessibilityLabel,
  syncDetail,
} from '../me-settings';

describe('connection rows', () => {
  it('describes a music service', () => {
    assert.equal(musicServiceDetail(true, 'loading'), 'Checking…');
    assert.equal(musicServiceDetail(true, 'connected'), 'Connected');
    assert.equal(musicServiceDetail(true, 'disconnected'), 'Not connected');
    // Switched off wins: the connection is kept but nothing uses it.
    assert.equal(musicServiceDetail(false, 'connected'), 'Off, hidden everywhere');
  });

  it('describes the AI assistants', () => {
    assert.equal(assistantsDetail(false, undefined), 'Available when online');
    assert.equal(assistantsDetail(true, undefined), 'Checking…');
    assert.equal(assistantsDetail(true, []), 'None connected');
    assert.equal(assistantsDetail(false, [{ clientName: 'Claude' }]), 'Claude is connected');
    assert.equal(
      assistantsDetail(true, [{ clientName: 'Claude' }, { clientName: 'Claude Code' }]),
      '2 connected',
    );
  });

  it('offers the three spoiler choices', () => {
    assert.deepEqual(
      SPOILER_OPTIONS.map((o) => o.label),
      ['Auto', 'Hide', 'Show'],
    );
  });
});

describe('region copy', () => {
  it('describes active and paused regions', () => {
    assert.equal(regionDetail({ radiusMiles: 40, active: true }), 'Within 40 miles');
    assert.equal(regionDetail({ radiusMiles: 25, active: false }), 'Paused · within 25 miles');
  });
});

describe('sync copy', () => {
  it('describes the offline copy', () => {
    const now = 1_000_000_000;
    const base = { online: true, pending: 0, syncing: false, lastWarmupAt: now - 120_000, now };
    assert.equal(offlineCopyDetail(base), 'Updated 2m ago');
    assert.equal(offlineCopyDetail({ ...base, pending: 1 }), '1 change waiting to send');
    assert.equal(
      offlineCopyDetail({ ...base, online: false, pending: 3 }),
      '3 changes waiting to send',
    );
    assert.equal(offlineCopyDetail({ ...base, pending: 3, syncing: true }), 'Syncing now…');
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
    assert.equal(syncDetail(true, null, now), 'Not saved on this phone yet');
    assert.equal(syncDetail(true, now - 120_000, now), 'Updated 2m ago');
    assert.match(syncDetail(true, Date.now() - 1), /^Updated /);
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
    assert.equal(groups.reduce((n, g) => n + g.actions.length, 0), 11);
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

describe('signOutMessage', () => {
  it('says what happens to changes that have not synced', () => {
    assert.match(signOutMessage(0), /Are you sure/);
    assert.match(signOutMessage(1), /^1 change hasn't synced yet\. It stays on this phone/);
    assert.match(signOutMessage(3), /^3 changes haven't synced yet\. They stay on this phone/);
  });
});
