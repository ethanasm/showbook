import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  mintConnectClaim,
  mintConnectTicket,
  readConnectClaim,
  readConnectTicket,
} from '../connect-ticket';
import { __resetKeyCacheForTests } from '../crypto';

let origKey: string | undefined;

beforeEach(() => {
  origKey = process.env.TOKEN_KEY;
  process.env.TOKEN_KEY = 'b'.repeat(64);
  __resetKeyCacheForTests();
});
afterEach(() => {
  mock.timers.reset();
  if (origKey === undefined) delete process.env.TOKEN_KEY;
  else process.env.TOKEN_KEY = origKey;
  __resetKeyCacheForTests();
});

describe('connect tickets and claims', () => {
  it('reads a ticket back for its own service only', () => {
    const ticket = mintConnectTicket('spotify', 'u1');
    assert.match(ticket, /^[A-Za-z0-9_-]+$/, 'safe in a URL as it is');
    assert.equal(readConnectTicket('spotify', ticket), 'u1');
    assert.equal(readConnectTicket('apple_music', ticket), null);
  });

  it('gives a claim to the account it was sealed for and nobody else', () => {
    const claim = mintConnectClaim('apple_music', 'u1', 'credential');
    assert.equal(readConnectClaim('apple_music', 'u1', claim), 'credential');
    assert.equal(readConnectClaim('apple_music', 'u2', claim), null);
    assert.equal(readConnectClaim('spotify', 'u1', claim), null);
  });

  it('does not take one for the other', () => {
    assert.equal(
      readConnectTicket('spotify', mintConnectClaim('spotify', 'u1', 'code')),
      null,
    );
    assert.equal(
      readConnectClaim('spotify', 'u1', mintConnectTicket('spotify', 'u1')),
      null,
    );
  });

  it('refuses anything expired, altered or made up', () => {
    mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const ticket = mintConnectTicket('spotify', 'u1');
    const flipped = ticket.slice(0, -2) + (ticket.endsWith('AA') ? 'BB' : 'AA');
    assert.equal(readConnectTicket('spotify', flipped), null);
    assert.equal(readConnectTicket('spotify', 'nonsense'), null);
    assert.equal(readConnectTicket('spotify', ''), null);
    mock.timers.tick(10 * 60 * 1000 + 1);
    assert.equal(readConnectTicket('spotify', ticket), null);
  });
});
