import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { newAccountsNote } from '../new-accounts-note';

describe('newAccountsNote', () => {
  it('says nothing when anyone can sign in', () => {
    assert.equal(newAccountsNote({ emails: [], domains: [] }, true), null);
    assert.equal(newAccountsNote({ emails: [], domains: [] }, false), null);
  });

  it('says new accounts are closed when either list is set', () => {
    for (const list of [
      { emails: ['a@example.com'], domains: [] },
      { emails: [], domains: ['example.com'] },
    ]) {
      assert.equal(newAccountsNote(list, false), 'New accounts aren’t open yet.');
      assert.match(newAccountsNote(list, true)!, /aren’t open yet, but anyone can look around the demo/);
    }
  });
});
