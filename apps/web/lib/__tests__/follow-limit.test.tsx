import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FollowLimitDialog } from '../../components/alerts/FollowLimitDialog';
import { closeFollowLimit, followOrChoose } from '../follow-limit';

const refusal = (active: { id: string; name: string }[], kind = 'venues') =>
  Object.assign(new Error('Full'), { data: { followLimit: { kind, max: active.length, active, wanted: 'The Chapel' } } });
const ROOM = { id: 'a', name: 'The Independent' };

afterEach(() => {
  closeFollowLimit();
  cleanup();
});

describe('a follow the plan has no room for', () => {
  it('goes through at once when there is room, and passes other errors on', async () => {
    assert.equal(await followOrChoose(async () => {}), true);
    await assert.rejects(followOrChoose(async () => { throw new Error('offline'); }), /offline/);
  });

  it('is sent again with what it takes the place of, after a failed try', async () => {
    const user = userEvent.setup();
    const sent: (string | undefined)[] = [];
    let broken = true;
    render(<FollowLimitDialog />);
    const outcome = followOrChoose(async (replacing) => {
      sent.push(replacing);
      if (!replacing) throw refusal([ROOM]);
      if (broken) throw new Error('offline');
    });
    await user.click(await screen.findByRole('button', { name: 'Switch venue' }));
    await screen.findByRole('alert');
    broken = false;
    await user.click(screen.getByRole('button', { name: 'Switch venue' }));
    assert.equal(await outcome, true);
    assert.deepEqual(sent, [undefined, 'a', 'a']);
    await waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
  });

  it('says so when they keep what they had', async () => {
    const user = userEvent.setup();
    render(<FollowLimitDialog />);
    const outcome = followOrChoose(async () => { throw refusal([ROOM]); });
    await user.click(await screen.findByRole('button', { name: 'Keep The Independent' }));
    assert.equal(await outcome, false);
  });

  it('asks again about what is followed now when that changed meanwhile', async () => {
    const user = userEvent.setup();
    const artists = ['Ada', 'Bea', 'Cleo'].map((name) => ({ id: name, name }));
    render(<FollowLimitDialog />);
    const outcome = followOrChoose(async (replacing) => {
      if (!replacing) throw refusal(artists, 'artists');
      if (replacing === 'Bea') throw refusal([artists[0]!, artists[2]!, { id: 'Dot', name: 'Dot' }], 'artists');
    });
    assert.equal((await screen.findByRole('button', { name: 'Switch artist' })).hasAttribute('disabled'), true);
    await user.click(screen.getByLabelText('Bea'));
    await user.click(screen.getByRole('button', { name: 'Switch artist' }));
    await user.click(await screen.findByLabelText('Dot'));
    assert.equal(screen.queryByLabelText('Bea'), null);
    await user.click(screen.getByRole('button', { name: 'Switch artist' }));
    assert.equal(await outcome, true);
  });
});
