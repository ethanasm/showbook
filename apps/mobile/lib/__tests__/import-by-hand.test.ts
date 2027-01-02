import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { enterByHand, takeByHand } from '../import-by-hand';

describe('enter details by hand', () => {
  const router = (canGoBack: boolean) => {
    const went: string[] = [];
    return { went, canGoBack: () => canGoBack, back: () => void went.push('back'), replace: (href: string) => void went.push(href) };
  };

  it('goes back to the form, which closes the list once', () => {
    const r = router(true);
    enterByHand(r);
    assert.deepEqual(r.went, ['back']);
    assert.deepEqual([takeByHand(), takeByHand()], [true, false]);
  });

  it('opens a new form where there is none behind it', () => {
    const r = router(false);
    enterByHand(r);
    assert.deepEqual(r.went, ['/add']);
    assert.equal(takeByHand(), false);
  });
});
