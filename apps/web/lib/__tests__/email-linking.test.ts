import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { googleHostsEmail } from '../email-linking';

describe('googleHostsEmail', () => {
  const cases: [string, Parameters<typeof googleHostsEmail>[0], boolean][] = [
    ['a Gmail address', { email: 'Ann@Gmail.com', email_verified: true }, true],
    ['a Workspace address', { email: 'ann@acme.com', email_verified: true, hd: 'acme.com' }, true],
    ['another address, though verified', { email: 'ann@yahoo.com', email_verified: true }, false],
    ['a lookalike domain', { email: 'ann@notgmail.com', email_verified: true }, false],
    ['an empty hd', { email: 'ann@acme.com', email_verified: true, hd: '' }, false],
    ['an unverified Gmail address', { email: 'ann@gmail.com', email_verified: false }, false],
    ['an unverified Workspace address', { email: 'ann@acme.com', hd: 'acme.com' }, false],
    ['no address', { email_verified: true, hd: 'acme.com' }, false],
  ];
  for (const [name, claims, expected] of cases) {
    it(`${expected ? 'trusts' : 'does not trust'} ${name}`, () => {
      assert.equal(googleHostsEmail(claims), expected);
    });
  }
});
