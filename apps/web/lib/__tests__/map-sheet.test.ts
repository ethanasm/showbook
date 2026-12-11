import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cycleDetent,
  detentHeights,
  nearestDetent,
  pinRadius,
  stepDetent,
  SHEET_PEEK_PX,
  SHEET_MEDIUM_INSET_PX,
  SHEET_TOP_GAP_PX,
} from '../map-sheet';

describe('detentHeights', () => {
  it('gives peek, half and full for a tall map', () => {
    assert.deepEqual(detentHeights(600), {
      peek: SHEET_PEEK_PX,
      half: 300,
      full: 600 - SHEET_TOP_GAP_PX,
    });
  });

  it('never lets half drop under peek or rise over full', () => {
    const h = detentHeights(300);
    assert.equal(h.peek, SHEET_PEEK_PX);
    assert.equal(h.half, SHEET_PEEK_PX);
    assert.equal(h.full, 288);
  });

  it('clamps everything to the area on a very short map', () => {
    assert.deepEqual(detentHeights(100), { peek: 88, half: 88, full: 88 });
  });

  it('treats a negative area as empty', () => {
    assert.deepEqual(detentHeights(-5), { peek: 0, half: 0, full: 0 });
  });
});

describe('nearestDetent', () => {
  it('snaps to the closest detent', () => {
    assert.equal(nearestDetent(220, 800), 'peek');
    assert.equal(nearestDetent(420, 800), 'half');
    assert.equal(nearestDetent(700, 800), 'full');
  });

  it('sends a sheet dragged past the top to full and past the bottom to peek', () => {
    assert.equal(nearestDetent(2000, 800), 'full');
    assert.equal(nearestDetent(-50, 800), 'peek');
  });
});

describe('stepDetent and cycleDetent', () => {
  it('steps up and down, clamped', () => {
    assert.equal(stepDetent('peek', 1), 'half');
    assert.equal(stepDetent('half', 1), 'full');
    assert.equal(stepDetent('full', 1), 'full');
    assert.equal(stepDetent('full', -1), 'half');
    assert.equal(stepDetent('peek', -1), 'peek');
  });

  it('cycles back to peek after full', () => {
    assert.equal(cycleDetent('peek'), 'half');
    assert.equal(cycleDetent('half'), 'full');
    assert.equal(cycleDetent('full'), 'peek');
  });
});

describe('pinRadius', () => {
  it('grows with the show count between 12 and 28', () => {
    assert.equal(pinRadius(0), 12);
    assert.equal(pinRadius(1), 12);
    assert.equal(pinRadius(4), 18);
    assert.equal(pinRadius(9), 28);
    assert.equal(pinRadius(50), 28);
    assert.equal(pinRadius(-3), 12);
  });
});

describe('detentHeights inset and bad input', () => {
  it('uses the medium inset so full matches map.css', () => {
    assert.equal(detentHeights(600, SHEET_MEDIUM_INSET_PX).full, 572);
    assert.equal(nearestDetent(570, 600, SHEET_MEDIUM_INSET_PX), 'full');
  });

  it('treats a non-finite area as zero', () => {
    assert.deepEqual(detentHeights(Number.NaN), { peek: 0, half: 0, full: 0 });
    assert.deepEqual(detentHeights(Number.POSITIVE_INFINITY), { peek: 0, half: 0, full: 0 });
  });
});
