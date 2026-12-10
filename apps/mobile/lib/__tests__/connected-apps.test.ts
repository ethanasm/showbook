import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { connectedAppSubtitle } from '../connected-apps';

describe('connectedAppSubtitle', () => {
  it('shows connect and last-used days', () => {
    assert.equal(
      connectedAppSubtitle({
        id: 'g1',
        clientName: 'Claude',
        createdAt: new Date('2026-12-01T12:00:00Z'),
        lastUsedAt: '2026-12-08T12:00:00Z',
      }),
      'Connected Dec 1, 2026 · last used Dec 8, 2026',
    );
  });

  it('says when a connection has never been used', () => {
    assert.equal(
      connectedAppSubtitle({
        id: 'g1',
        clientName: 'Claude',
        createdAt: '2026-12-01T12:00:00Z',
        lastUsedAt: null,
      }),
      'Connected Dec 1, 2026 · not used yet',
    );
  });
});
