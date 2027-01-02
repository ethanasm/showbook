import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { answerFollowLimit, askFollowLimit, followLimitFor, offerFollowLimit, onFollowLimit, replaceFollow } from '../follow-limit';
import { clearCacheOnSignOut } from '../cache/db';

const refusal = (...names: string[]) =>
  Object.assign(new Error('Full'), {
    data: { followLimit: { kind: 'artists', max: names.length, active: names.map((name) => ({ id: name, name })), wanted: 'Dot' } },
  });

afterEach(() => answerFollowLimit(false));

describe('askFollowLimit', () => {
  it('leaves every other failure to the screen', async () => {
    assert.equal(await askFollowLimit(new Error('offline'), async () => {}), null);
    assert.equal(await replaceFollow('Ada'), 'failed');
  });

  it('sends the follow again, also after it failed or the list changed', async () => {
    const sent: string[] = [];
    const answers = [new Error('offline'), refusal('Ada', 'Cleo'), null];
    const asked = askFollowLimit(refusal('Ada', 'Bea'), async (replacing) => {
      sent.push(replacing);
      const err = answers.shift();
      if (err) throw err;
    });
    assert.equal(await replaceFollow('Bea'), 'failed');
    assert.equal(await replaceFollow('Bea'), 'asked again');
    assert.equal(await replaceFollow('Cleo'), 'switched');
    assert.equal(await asked, true);
    assert.deepEqual(sent, ['Bea', 'Bea', 'Cleo']);
  });

  it('keeps what they had when they say so, or when another follow asks', async () => {
    const first = askFollowLimit(refusal('Ada'), async () => {});
    const second = askFollowLimit(refusal('Ada'), async () => {});
    assert.equal(await first, false);
    answerFollowLimit(false);
    assert.equal(await second, false);
  });

  it('is asked by the screen in front, never by one that is hidden', async () => {
    let told = 0;
    const quiet = onFollowLimit(() => { told++; });
    const leaveAdd = offerFollowLimit('add');
    // The root mounts after the first screen, and still comes last.
    const leaveRoot = offerFollowLimit('root', { root: true });
    leaveAdd();
    const leaveSearch = offerFollowLimit('search');
    const leaveVenue = offerFollowLimit('venue');
    leaveSearch();
    const asked = askFollowLimit(refusal('Ada'), async () => {});
    assert.deepEqual(['add', 'root', 'search', 'venue'].map((id) => followLimitFor(id) !== null), [false, false, false, true]);
    told = 0;
    leaveVenue();
    assert.ok(told > 0);
    assert.equal(await asked, false, 'left without an answer');
    const next = askFollowLimit(refusal('Ada'), async () => {});
    assert.notEqual(followLimitFor('root'), null);
    answerFollowLimit(false);
    assert.equal(await next, false);
    leaveRoot();
    quiet();
  });

  it('sends nothing for somebody who has signed out', async () => {
    let sent = 0;
    const asked = askFollowLimit(refusal('Ada'), async () => { sent++; });
    await clearCacheOnSignOut('u1');
    assert.equal(await replaceFollow('Ada'), 'failed');
    assert.equal(await asked, false);
    assert.equal(sent, 0);
  });
});
