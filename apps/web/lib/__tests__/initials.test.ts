import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deriveInitials } from '../initials';

describe('deriveInitials', () => {
  it('uses the first and last name, or two letters of one word', () => {
    assert.equal(deriveInitials('Ada Grace Lovelace', null), 'AL');
    assert.equal(deriveInitials('ada', null), 'AD');
  });
  it('falls back to the email, then a question mark', () => {
    assert.equal(deriveInitials('', 'sam@example.com'), 'SA');
    assert.equal(deriveInitials(null, undefined), '?');
  });
});
