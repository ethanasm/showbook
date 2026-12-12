/**
 * Sheet primitive — layout regression coverage.
 *
 * The bottom-sheet's inner View must apply `height: <snap>` (not
 * `maxHeight: <snap>`) so that `flex: 1` children — like the
 * scrollable visit list inside the Map tab's venue sheet — have a
 * defined parent height to grow into. With only `maxHeight`, Yoga
 * treats the parent as indefinite, `flex: 1` resolves to 0, and the
 * sheet collapses to ~zero visible height; the user only sees the
 * gray backdrop. See #map-popup-regression.
 */

require('./_setup-rn-mocks.cjs');

const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const { ThemeProvider } = require('../../lib/theme.ts');
const { Sheet } = require('../Sheet.tsx');

function render(node) {
  let renderer;
  TestRenderer.act(() => {
    renderer = TestRenderer.create(
      React.createElement(ThemeProvider, null, node),
    );
  });
  return renderer;
}

function flattenStyle(style) {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.filter(Boolean).map(flattenStyle));
  }
  return style;
}

describe('Sheet', () => {
  it('renders the inner sheet panel with a fixed height (not maxHeight)', () => {
    const r = render(
      React.createElement(
        Sheet,
        { open: true, onClose: () => {}, snapPoints: ['45%'] },
        React.createElement('rn-text', { testID: 'sheet-body' }, 'hello'),
      ),
    );

    // Window height in the stub is 812; 45% of 812 = ~365.
    const expectedHeight = Math.round(812 * 0.45);

    // The inner sheet panel is the rn-view that owns the snap-point
    // height — find it by inspecting the style for that height value.
    const panel = r.root.findAll((node) => {
      if (node.type !== 'rn-view') return false;
      const style = flattenStyle(node.props.style);
      return style.height === expectedHeight;
    });
    assert.equal(
      panel.length,
      1,
      `expected exactly one inner sheet view with height=${expectedHeight}, found ${panel.length}`,
    );

    // And it must NOT also be using maxHeight at the snap-point value
    // — that's the regression we're guarding against. flex:1 children
    // need a definite height to flex against.
    const style = flattenStyle(panel[0].props.style);
    assert.equal(style.maxHeight, undefined, 'sheet panel should not set maxHeight');
  });

  it('caps the height to the screen size when snapPoint resolves larger', () => {
    const r = render(
      React.createElement(
        Sheet,
        { open: true, onClose: () => {}, snapPoints: [2000] },
        React.createElement('rn-text', null, 'hello'),
      ),
    );
    // Numeric snap point 2000 > screen height 812 — clamped to 812.
    const panel = r.root.findAll((node) => {
      if (node.type !== 'rn-view') return false;
      const style = flattenStyle(node.props.style);
      return style.height === 812;
    });
    assert.equal(panel.length, 1);
  });

  it('wraps the sheet in a KeyboardAvoidingView so inputs stay visible above the keyboard', () => {
    // Regression: the rename-venue sheet (and any other sheet that hosts
    // a TextInput) had the keyboard overlay the field on iOS because the
    // Modal does not propagate the activity's keyboard inset.
    const r = render(
      React.createElement(
        Sheet,
        { open: true, onClose: () => {}, snapPoints: ['42%'] },
        React.createElement('rn-textinput', { testID: 'sheet-input' }),
      ),
    );
    const kav = r.root.findAllByType('rn-keyboardavoidingview');
    assert.equal(kav.length, 1, 'Sheet must wrap its contents in a KeyboardAvoidingView');
    assert.equal(kav[0].props.behavior, 'padding');
  });

  it('renders the panel in exactly one view, fitted to contentHeight on a phone', () => {
    const r = render(
      React.createElement(
        Sheet,
        { open: true, onClose: () => {}, snapPoints: ['44%'], contentHeight: 152 },
        React.createElement('rn-text', null, 'rows'),
      ),
    );
    const panel = r.root.findAll(
      (node) => node.type === 'rn-view' && node.props.testID === 'sheet-panel',
    );
    assert.equal(panel.length, 1);
    // 152 body + 48 bottom chrome + 0 safe-area inset (stub); snapPoints ignored.
    assert.equal(flattenStyle(panel[0].props.style).height, 200);
  });

  function panelStyle(r) {
    const panel = r.root.findAll(
      (node) => node.type === 'rn-view' && node.props.testID === 'sheet-panel',
    );
    assert.equal(panel.length, 1);
    return flattenStyle(panel[0].props.style);
  }

  describe('fit', () => {
    function renderFit(props) {
      return render(
        React.createElement(
          Sheet,
          { open: true, onClose: () => {}, fit: true, bodyTestID: 'fit-body', ...props },
          React.createElement('rn-text', null, 'rows'),
        ),
      );
    }

    it('owns a ScrollView around the children, with the given style and testID', () => {
      const body = { paddingTop: 8 };
      const r = renderFit({ estimatedContentHeight: 152, bodyStyle: body });
      const scroll = r.root.findAllByType('rn-scrollview');
      assert.equal(scroll.length, 1);
      assert.equal(scroll[0].props.testID, 'fit-body');
      assert.equal(scroll[0].props.contentContainerStyle, body);
      assert.equal(scroll[0].findAllByType('rn-text').length, 1);
    });

    it('passes bodyKeyboardShouldPersistTaps to its ScrollView, unset by default', () => {
      assert.equal(
        renderFit({}).root.findByType('rn-scrollview').props.keyboardShouldPersistTaps,
        undefined,
      );
      assert.equal(
        renderFit({ bodyKeyboardShouldPersistTaps: 'handled' }).root.findByType('rn-scrollview').props
          .keyboardShouldPersistTaps,
        'handled',
      );
    });

    it('sizes to the estimate first, then to the measured body', () => {
      const r = renderFit({ estimatedContentHeight: 152 });
      // 152 + 48 bottom chrome.
      assert.equal(panelStyle(r).height, 200);
      const scroll = r.root.findByType('rn-scrollview');
      // ShowActionSheet with five rows: 8 + 5 x 48 = 248 body, 296 sheet.
      TestRenderer.act(() => scroll.props.onContentSizeChange(375, 248));
      assert.equal(panelStyle(r).height, 296);
      // Sub-point jitter keeps the height.
      TestRenderer.act(() => scroll.props.onContentSizeChange(375, 248.4));
      assert.equal(panelStyle(r).height, 296);
    });

    it('stops at 90% of the window on a phone, past which the body scrolls', () => {
      const r = renderFit({ estimatedContentHeight: 152 });
      const scroll = r.root.findByType('rn-scrollview');
      TestRenderer.act(() => scroll.props.onContentSizeChange(375, 2000));
      assert.equal(panelStyle(r).height, Math.floor(812 * 0.9));
    });

    it('falls back to the snap point until measured when there is no estimate', () => {
      const r = renderFit({ snapPoints: ['45%'] });
      assert.equal(panelStyle(r).height, Math.round(812 * 0.45));
    });

    it('contentHeight overrides fit: no Sheet-owned ScrollView, fixed height', () => {
      const r = renderFit({ estimatedContentHeight: 152, contentHeight: 100 });
      assert.equal(r.root.findAllByType('rn-scrollview').length, 0);
      assert.equal(panelStyle(r).height, 148);
    });
  });

  describe('dismissal', () => {
    it('closes from the VoiceOver escape scrub and from onRequestClose (Android back, Escape on web)', () => {
      let closed = 0;
      const onClose = () => {
        closed += 1;
      };
      const r = render(React.createElement(Sheet, { open: true, onClose }, null));
      const panel = r.root.findAll(
        (node) => node.type === 'rn-view' && node.props.testID === 'sheet-panel',
      )[0];
      panel.props.onAccessibilityEscape();
      r.root.findByType('rn-modal').props.onRequestClose();
      assert.equal(closed, 2);
    });
  });

  it('allows every orientation, so iPad rotation re-presents the open sheet', () => {
    const r = render(
      React.createElement(Sheet, { open: true, onClose: () => {} }, null),
    );
    const modal = r.root.findAllByType('rn-modal');
    assert.equal(modal.length, 1);
    assert.deepEqual(modal[0].props.supportedOrientations, [
      'portrait',
      'portrait-upside-down',
      'landscape-left',
      'landscape-right',
    ]);
  });

  describe('form presentation at 820x1180 (medium)', () => {
    const RN = require('react-native');
    let originalGet;
    beforeEach(() => {
      originalGet = RN.Dimensions.get;
      RN.Dimensions.get = () => ({ width: 820, height: 1180, scale: 2, fontScale: 1 });
    });
    afterEach(() => {
      RN.Dimensions.get = originalGet;
    });

    function panelOf(r) {
      const panel = r.root.findAll(
        (node) => node.type === 'rn-view' && node.props.testID === 'sheet-panel',
      );
      assert.equal(panel.length, 1);
      return flattenStyle(panel[0].props.style);
    }

    it('is a centred 540-wide card; a percentage resolves against the 844pt phone', () => {
      const r = render(
        React.createElement(
          Sheet,
          { open: true, onClose: () => {}, snapPoints: ['44%'] },
          React.createElement('rn-text', null, 'hello'),
        ),
      );
      const style = panelOf(r);
      assert.equal(style.width, 540);
      assert.equal(style.height, Math.round(0.44 * 844));
      // Centred both ways by the root.
      const kav = flattenStyle(r.root.findAllByType('rn-keyboardavoidingview')[0].props.style);
      assert.equal(kav.justifyContent, 'center');
      assert.equal(kav.alignItems, 'center');
      // No drag handle on a form sheet: the only 40x5 view would be the handle.
      const handles = r.root.findAll((node) => {
        if (node.type !== 'rn-view') return false;
        const st = flattenStyle(node.props.style);
        return st.width === 40 && st.height === 5;
      });
      assert.equal(handles.length, 0);
    });

    it('fit: three ShowActionSheet rows measure to a 192pt form sheet', () => {
      const r = render(
        React.createElement(
          Sheet,
          { open: true, onClose: () => {}, fit: true, estimatedContentHeight: 152 },
          React.createElement('rn-text', null, 'rows'),
        ),
      );
      assert.equal(panelOf(r).height, 192);
      const scroll = r.root.findByType('rn-scrollview');
      TestRenderer.act(() => scroll.props.onContentSizeChange(540, 152));
      assert.equal(panelOf(r).height, 192);
    });

    it('fits contentHeight exactly: body + 40pt form chrome, no blank band', () => {
      const r = render(
        React.createElement(
          Sheet,
          { open: true, onClose: () => {}, contentHeight: 152 },
          React.createElement('rn-text', null, 'rows'),
        ),
      );
      const style = panelOf(r);
      assert.equal(style.width, 540);
      assert.equal(style.height, 192);
    });
  });
});
