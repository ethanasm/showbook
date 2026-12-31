import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SIGNIN_EMAIL_TAKEN } from '@showbook/shared';
import { signInErrorMessage } from '../sign-in-error';

describe('signInErrorMessage', () => {
  it('says nothing without an error', () => {
    assert.equal(signInErrorMessage(undefined), null);
    assert.equal(signInErrorMessage(''), null);
  });

  it('has its own words for every code that sends people to the home page', () => {
    assert.equal(signInErrorMessage('EmailTaken'), SIGNIN_EMAIL_TAKEN);
    for (const [code, words] of [
      ['AccessDenied', /isn't on the allowlist/],
      ['AtCapacity', /isn't taking new accounts/],
      ['DemoBusy', /Too many demo sign-ins/],
      ['DemoFailed', /demo didn't open/],
      ['Verification', /no longer valid/],
      ['Configuration', /sign-in configuration/],
      ['OAuthAccountNotLinked', /different sign-in method/],
      ['AccountNotLinked', /different sign-in method/],
    ] as const) {
      assert.match(signInErrorMessage(code) ?? '', words, code);
    }
  });

  it('falls back to a general message for a code it does not know', () => {
    assert.match(signInErrorMessage('Whatever') ?? '', /Something went wrong signing you in/);
  });
});
