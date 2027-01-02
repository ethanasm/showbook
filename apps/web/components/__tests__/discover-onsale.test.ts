import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onSaleParts } from '../../app/(app)/discover/AnnouncementRow';

type Input = Parameters<typeof onSaleParts>[0];
const TODAY = '2026-12-10';

describe('onSaleParts', () => {
  it('says since when the sale date has passed', () => {
    assert.deepEqual(onSaleParts({ onSaleStatus: 'on_sale', onSaleDate: '2026-08-07T14:00:00.000Z' }, TODAY), {
      status: 'On sale',
      detail: 'since Aug 7',
    });
  });

  it('says when a future sale opens, with the year outside this one', () => {
    assert.equal(
      onSaleParts({ onSaleStatus: 'announced', onSaleDate: '2026-12-12' }, TODAY).detail,
      'on sale Dec 12',
    );
    assert.equal(
      onSaleParts({ onSaleStatus: 'announced', onSaleDate: '2027-01-15T15:00:00.000Z' }, TODAY).detail,
      'on sale Jan 15, 2027',
    );
  });

  it('accepts a Date, as the server render hands it over', () => {
    const input = { onSaleStatus: 'on_sale', onSaleDate: new Date('2026-08-07T14:00:00.000Z') } as unknown as Input;
    assert.equal(onSaleParts(input, TODAY).detail, 'since Aug 7');
  });

  it("uses the venue's calendar day, whatever the local timezone", () => {
    // 5 PM in Los Angeles on Dec 10.
    const input = { onSaleStatus: 'announced', onSaleDate: '2026-12-11T01:00:00.000Z' } as const;
    assert.equal(onSaleParts({ ...input, venue: { timeZone: 'America/Los_Angeles' } }, TODAY).detail, 'on sale today');
    assert.equal(onSaleParts({ ...input, timeZone: 'Europe/London' }, TODAY).detail, 'on sale Dec 11');
  });

  it('has no date detail when sold out, cancelled, or with no date', () => {
    assert.equal(onSaleParts({ onSaleStatus: 'sold_out', onSaleDate: '2026-08-07' }, TODAY).detail, null);
    assert.equal(onSaleParts({ onSaleStatus: 'cancelled', onSaleDate: null }, TODAY).detail, null);
    assert.equal(onSaleParts({ onSaleStatus: 'announced', onSaleDate: null }, TODAY).detail, 'sale date not announced');
    assert.equal(onSaleParts({ onSaleStatus: 'on_sale', onSaleDate: null }, TODAY).detail, null);
    assert.equal(onSaleParts({ onSaleStatus: 'on_sale', onSaleDate: 'not a date' }, TODAY).detail, null);
  });
});
