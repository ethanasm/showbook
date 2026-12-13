/**
 * DailyLimitNotice tests: the status role, the stable testID, the copy,
 * and the compact variant. Renders through the standard RN host stub
 * used by the rest of the mobile component test suite.
 */

require('./_setup-rn-mocks.cjs');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const { ThemeProvider } = require('../../lib/theme.ts');
const { DailyLimitNotice } = require('../DailyLimitNotice.tsx');

const RESET = '2026-12-13T00:00:00.000Z';

function render(props) {
  let renderer;
  TestRenderer.act(() => {
    renderer = TestRenderer.create(
      React.createElement(ThemeProvider, null, React.createElement(DailyLimitNotice, props)),
    );
  });
  return renderer;
}

function texts(renderer) {
  return renderer.root.findAllByType('rn-text').map((n) => {
    const children = Array.isArray(n.props.children)
      ? n.props.children.join('')
      : String(n.props.children ?? '');
    return children;
  });
}

function notice(renderer, testID = 'daily-limit-notice') {
  return renderer.root.findAllByType('rn-view').find((v) => v.props.testID === testID);
}

function flatStyle(node) {
  return Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
}

describe('DailyLimitNotice', () => {
  it('is a polite status region with a stable testID', () => {
    const r = render({ limit: { limit: 'places', resetsAt: RESET } });
    const root = notice(r);
    assert.ok(root, 'daily-limit-notice rendered');
    assert.equal(root.props.role, 'status');
    assert.equal(root.props.accessibilityLiveRegion, 'polite');
    assert.match(root.props.accessibilityLabel, /^Daily limit reached\. Venue search is paused until .+\.$/);
  });

  it('says what is paused and until when', () => {
    const r = render({ limit: { limit: 'ai', resetsAt: RESET } });
    const [title, body] = texts(r);
    assert.equal(title, 'Daily limit reached');
    assert.match(body, /^AI-assisted features are paused until .+\.$/);
  });

  it('appends the hint to the body', () => {
    const r = render({
      limit: { limit: 'places', resetsAt: RESET },
      hint: 'You can still type the venue by hand.',
    });
    assert.match(texts(r)[1], /^Venue search is paused until .+\. You can still type the venue by hand\.$/);
  });

  it('has a tighter compact variant', () => {
    const regular = flatStyle(notice(render({ limit: { limit: 'spend', resetsAt: RESET } })));
    const compact = flatStyle(
      notice(render({ limit: { limit: 'spend', resetsAt: RESET }, compact: true })),
    );
    assert.ok(compact.paddingVertical < regular.paddingVertical);
  });

  it('takes a style and a testID override', () => {
    const r = render({
      limit: { limit: 'ticketmaster', resetsAt: RESET },
      style: { marginTop: 7 },
      testID: 'tm-limit',
    });
    const root = notice(r, 'tm-limit');
    assert.ok(root);
    assert.equal(flatStyle(root).marginTop, 7);
  });
});
