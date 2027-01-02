import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { InputMaxLength } from '@showbook/shared';

import { formPatchFromParams } from '../addShow';
import type { ParsedPass } from '../wallet/parse-pkpass';
import { passFormParams, passFromParams, passRoute } from '../wallet/pass-params';

const PARSED: ParsedPass = {
  headliner: 'Come From Away', venueName: 'Berkeley Playhouse', showDate: '2027-02-20', startTime: '19:00',
  seat: 'Orchestra · Row C · Seat 4', kindHint: 'theatre', serialNumber: 'w-1', passTypeIdentifier: 'pass.x',
};

describe('Wallet pass params', () => {
  it('opens the review with everything the pass gave', () => {
    const { pathname, params } = passRoute(PARSED);
    assert.equal(pathname, '/integrations/wallet');
    assert.deepEqual(passFromParams(params), {
      serialNumber: 'w-1', passTypeIdentifier: 'pass.x', title: 'Come From Away', venueName: 'Berkeley Playhouse',
      kind: 'theatre', date: '2027-02-20', time: '19:00', seat: 'Orchestra · Row C · Seat 4',
    });
  });

  it('leaves out what the pass did not give, and what no show can have', () => {
    const { params } = passRoute({ ...PARSED, showDate: null, startTime: null, seat: null, kindHint: null });
    assert.deepEqual(Object.keys(passFromParams(params)), ['serialNumber', 'passTypeIdentifier', 'title', 'venueName']);
    assert.equal(passFromParams({ walletDate: '2027-02-31' }).date, undefined);
    // Longer than the server takes.
    assert.equal(passFromParams({ seatHint: 'x'.repeat(500) }).seat?.length, InputMaxLength.seat);
  });

  it('opens the form when there is nothing to match', () => {
    assert.equal(passRoute({ ...PARSED, headliner: null }).pathname, '/add/form');
    assert.equal(passRoute({ ...PARSED, venueName: null }).pathname, '/add/form');
  });

  it('takes the corrections along to the form', () => {
    const pass = passFromParams(passRoute(PARSED).params);
    const params = passFormParams(pass, { date: '2027-02-21', seat: 'Box 2', price: '48', ticketCount: 2 });
    const { title, date, seat, kind, pricePaid, ticketCount } = formPatchFromParams(params, () => 'row');
    assert.deepEqual([title, date, seat, kind, pricePaid, ticketCount], ['Come From Away', '2027-02-21', 'Box 2', 'theatre', '48', '2']);
    // The start belongs to the day it is saved with.
    assert.equal(params.walletDate, '2027-02-21');
    assert.equal(formPatchFromParams(passFormParams({ ...pass, kind: undefined }), () => 'row').kind, 'concert');
  });
});
