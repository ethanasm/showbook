import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { dollars, initialsFor, mediaGridColumns, mediaTileSize, showDetailLayout } from '../show-detail-layout';

describe('showDetailLayout', () => {
  it('stacks below 600, centres a column to 899, splits from 900', () => {
    assert.equal(showDetailLayout(320), 'stacked');
    assert.equal(showDetailLayout(599), 'stacked');
    assert.equal(showDetailLayout(600), 'column');
    assert.equal(showDetailLayout(850), 'column');
    assert.equal(showDetailLayout(899), 'column');
    assert.equal(showDetailLayout(900), 'split');
    assert.equal(showDetailLayout(1366), 'split');
  });
  it('treats an unmeasured width as stacked', () => {
    assert.equal(showDetailLayout(Number.NaN), 'stacked');
    assert.equal(showDetailLayout(0), 'stacked');
  });
});

describe('dollars', () => {
  it('always shows cents, and nothing for no amount', () => {
    assert.equal(dollars('1250'), '$1,250.00');
    assert.equal(dollars('55.5'), '$55.50');
    assert.equal(dollars(null), null);
    assert.equal(dollars('free'), null);
  });
});

describe('initialsFor', () => {
  it('takes two letters', () => {
    assert.equal(initialsFor('Wolf Parade'), 'WP');
    assert.equal(initialsFor('Lorde'), 'LO');
    assert.equal(initialsFor('  The  Beaches '), 'TB');
    assert.equal(initialsFor(''), '?');
  });
});

describe('media grid sizing', () => {
  it('fits three tiles on a phone and four on iPad', () => {
    assert.equal(mediaGridColumns(288), 3);
    assert.equal(mediaGridColumns(358), 3);
    assert.equal(mediaGridColumns(688), 4);
    assert.equal(mediaGridColumns(0), 3);
    assert.equal(mediaGridColumns(Number.NaN), 3);
  });
  it('divides the width less the gaps', () => {
    assert.equal(mediaTileSize(358, 3), 115);
    assert.equal(mediaTileSize(688, 4), 167);
    assert.equal(mediaTileSize(0, 3), 0);
    assert.equal(mediaTileSize(300, 0), 0);
  });
});
