import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FORWARD_WORDS, passAllowance } from '../import-sources';
import type { PassShow } from '../plans';

describe('import sources', () => {
  it('names who reads the mail before forwarding is turned on', () => {
    assert.match(FORWARD_WORDS.askText, /Groq/);
    assert.match(FORWARD_WORDS.askText, /not the email/);
  });

  it('says what a pass has left, and nothing without one', () => {
    const pass = { title: 'Come From Away', day: 'Sat, Feb 20, 2027', start: '7 PM PT' } as PassShow;
    assert.deepEqual(passAllowance({ pass, passEmails: 2 }), {
      title: 'Come From Away · Sat, Feb 20, 2027, 7 PM PT',
      text: '2 of 5 emails used. Wallet uses none.',
    });
    assert.equal(passAllowance({ pass: null, passEmails: 0 }), null);
    assert.equal(passAllowance(undefined), null);
  });
});
