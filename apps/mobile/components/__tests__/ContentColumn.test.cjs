/**
 * ContentColumn: the cap per kind and class, the `content-column` testID the
 * size-class audit looks for, and `fill`.
 */

require('./_setup-rn-mocks.cjs');

const { afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const RN = require('react-native');
const { ContentColumn } = require('../design-system/ContentColumn.tsx');

const originalGet = RN.Dimensions.get;
afterEach(() => {
  RN.Dimensions.get = originalGet;
});

function styleOf(props, width = 375) {
  RN.Dimensions.get = () => ({ width, height: 1000, scale: 2, fontScale: 1 });
  let r;
  TestRenderer.act(() => {
    r = TestRenderer.create(React.createElement(ContentColumn, props, null));
  });
  const view = r.root.findByType('rn-view');
  return { testID: view.props.testID, style: RN.StyleSheet.flatten(view.props.style) };
}

describe('ContentColumn', () => {
  it('defaults testID to content-column', () => {
    assert.equal(styleOf({ kind: 'list' }).testID, 'content-column');
    assert.equal(styleOf({ kind: 'list', testID: 'x' }).testID, 'x');
  });

  it('is uncapped on phone for every kind', () => {
    for (const kind of ['form', 'list', 'narrow']) {
      assert.equal(styleOf({ kind }).style.maxWidth, undefined, kind);
    }
  });

  it('caps form 640, list 720 and narrow 480 on medium and tablet', () => {
    for (const width of [820, 1366]) {
      assert.equal(styleOf({ kind: 'form' }, width).style.maxWidth, 640);
      assert.equal(styleOf({ kind: 'list' }, width).style.maxWidth, 720);
      assert.equal(styleOf({ kind: 'narrow' }, width).style.maxWidth, 480);
    }
  });

  it('has no flex unless fill is set', () => {
    assert.equal(styleOf({ kind: 'form' }).style.flex, undefined);
    assert.equal(styleOf({ kind: 'form', fill: true }).style.flex, 1);
  });
});
