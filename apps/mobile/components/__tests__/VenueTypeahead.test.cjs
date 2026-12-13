/**
 * VenueTypeahead component tests.
 *
 * Uses react-test-renderer with the local react-native shim from
 * `_setup-rn-mocks.cjs`. Each test renders the component, asserts on
 * the produced tree (props, children), and triggers Pressable
 * `onPress` / TextInput `onChangeText` directly off the tree.
 *
 * The debounce assertion uses MockTracker.timers to fast-forward
 * setTimeout deterministically.
 */

require('./_setup-rn-mocks.cjs');

const { describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const { ThemeProvider } = require('../../lib/theme.ts');
const { VenueTypeahead } = require('../VenueTypeahead.tsx');

const SAMPLES = [
  { id: 'v1', name: 'Greek Theatre', city: 'Berkeley', stateRegion: 'California' },
  { id: 'v2', name: 'Walter Kerr Theatre', city: 'New York', stateRegion: 'New York' },
];

function renderTypeahead(overrides = {}) {
  const props = {
    value: '',
    onChange: () => {},
    onSelect: () => {},
    onSearch: () => {},
    suggestions: [],
    ...overrides,
  };
  let renderer;
  TestRenderer.act(() => {
    renderer = TestRenderer.create(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(VenueTypeahead, props),
      ),
    );
  });
  return renderer;
}

function findInput(renderer) {
  return renderer.root.findAllByType('rn-textinput')[0];
}

function findSuggestionRows(renderer) {
  // Suggestion rows are Pressable host elements that have an
  // accessibilityLabel starting with "Select ".
  return renderer.root
    .findAllByType('rn-pressable')
    .filter((p) => typeof p.props.accessibilityLabel === 'string' && p.props.accessibilityLabel.startsWith('Select '));
}

describe('VenueTypeahead', () => {
  it('renders nothing in the suggestion list when value is empty', () => {
    const renderer = renderTypeahead({ value: '', suggestions: SAMPLES });
    assert.equal(findSuggestionRows(renderer).length, 0);
  });

  it('renders nothing on mount when value is pre-filled until the user focuses the input', () => {
    // Edit-form case: the parent pre-fills the query with the existing
    // venue name. Without a focus gate the dropdown would pop open
    // before the user touches the field.
    const renderer = renderTypeahead({ value: 'Golden Gate Park', suggestions: SAMPLES });
    assert.equal(findSuggestionRows(renderer).length, 0);
    TestRenderer.act(() => {
      findInput(renderer).props.onFocus();
    });
    assert.equal(findSuggestionRows(renderer).length, 2);
  });

  it('renders suggestions when value is non-empty and the input has been focused', () => {
    const renderer = renderTypeahead({ value: 'gre', suggestions: SAMPLES });
    TestRenderer.act(() => {
      findInput(renderer).props.onFocus();
    });
    const rows = findSuggestionRows(renderer);
    assert.equal(rows.length, 2);
  });

  it('calls onSelect with the chosen venue when a row is pressed', () => {
    const onSelect = mock.fn();
    const renderer = renderTypeahead({
      value: 'gre',
      suggestions: SAMPLES,
      onSelect,
    });
    TestRenderer.act(() => {
      findInput(renderer).props.onFocus();
    });
    const rows = findSuggestionRows(renderer);
    TestRenderer.act(() => {
      rows[0].props.onPress();
    });
    assert.equal(onSelect.mock.callCount(), 1);
    assert.deepEqual(onSelect.mock.calls[0].arguments[0], SAMPLES[0]);
  });

  it('debounces: rapid typing fires onSearch exactly once', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const onSearch = mock.fn();
      let value = '';
      const onChange = (next) => {
        value = next;
      };
      let renderer;
      TestRenderer.act(() => {
        renderer = TestRenderer.create(
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(VenueTypeahead, {
              value,
              onChange,
              onSelect: () => {},
              onSearch,
              suggestions: [],
              debounceMs: 50,
            }),
          ),
        );
      });
      TestRenderer.act(() => {
        findInput(renderer).props.onFocus();
      });

      // Type "g", "gr", "gre", "gree" within 30ms each — well under the
      // 50ms debounce window. Only the final settled value should fire
      // onSearch.
      const sequence = ['g', 'gr', 'gre', 'gree'];
      for (const next of sequence) {
        value = next;
        TestRenderer.act(() => {
          renderer.update(
            React.createElement(
              ThemeProvider,
              null,
              React.createElement(VenueTypeahead, {
                value,
                onChange,
                onSelect: () => {},
                onSearch,
                suggestions: [],
                debounceMs: 50,
              }),
            ),
          );
        });
        TestRenderer.act(() => {
          mock.timers.tick(30);
        });
      }
      // Settle past the debounce window.
      TestRenderer.act(() => {
        mock.timers.tick(60);
      });

      assert.equal(onSearch.mock.callCount(), 1);
      assert.equal(onSearch.mock.calls[0].arguments[0], 'gree');
    } finally {
      mock.timers.reset();
    }
  });

  it('passes the trimmed query to onSearch (whitespace-only input is ignored)', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const onSearch = mock.fn();
      let renderer;
      TestRenderer.act(() => {
        renderer = TestRenderer.create(
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(VenueTypeahead, {
              value: '   ',
              onChange: () => {},
              onSelect: () => {},
              onSearch,
              suggestions: [],
              debounceMs: 10,
            }),
          ),
        );
      });
      TestRenderer.act(() => {
        findInput(renderer).props.onFocus();
      });
      TestRenderer.act(() => {
        mock.timers.tick(50);
      });
      assert.equal(onSearch.mock.callCount(), 0);
      void renderer;
    } finally {
      mock.timers.reset();
    }
  });

  it('hides the suggestion list after a row is selected and reopens when the user types again', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const onSearch = mock.fn();
      let value = 'gre';
      let renderer;
      const buildTree = () =>
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(VenueTypeahead, {
            value,
            onChange: (next) => {
              value = next;
            },
            onSelect: () => {
              // Mirror the real parent: echo the venue name into
              // the input so `value` stays non-empty.
              value = SAMPLES[0].name;
            },
            onSearch,
            suggestions: SAMPLES,
            debounceMs: 10,
          }),
        );
      const render = () => {
        TestRenderer.act(() => {
          if (renderer) {
            renderer.update(buildTree());
          } else {
            renderer = TestRenderer.create(buildTree());
          }
        });
      };
      render();
      TestRenderer.act(() => {
        findInput(renderer).props.onFocus();
      });
      render();
      assert.equal(findSuggestionRows(renderer).length, 2);

      // Tap the first suggestion.
      TestRenderer.act(() => {
        findSuggestionRows(renderer)[0].props.onPress();
      });
      // Re-render with the parent's updated value.
      render();
      // Settle past the debounce window; the debounced effect must not
      // re-fire onSearch against the post-select value and the dropdown
      // must stay hidden.
      TestRenderer.act(() => {
        mock.timers.tick(50);
      });
      render();
      assert.equal(findSuggestionRows(renderer).length, 0);
      const callsAfterSelect = onSearch.mock.callCount();

      // User types again: dropdown should reopen on the next render.
      TestRenderer.act(() => {
        findInput(renderer).props.onChangeText('walter');
      });
      render();
      assert.equal(findSuggestionRows(renderer).length, 2);
      TestRenderer.act(() => {
        mock.timers.tick(50);
      });
      assert.ok(
        onSearch.mock.callCount() > callsAfterSelect,
        'onSearch should fire again once the user resumes typing',
      );
    } finally {
      mock.timers.reset();
    }
  });

  it('shows the notice in the results area while there is text, even with no suggestions', () => {
    const noticeNode = React.createElement('rn-view', { testID: 'the-notice' });
    const hasNotice = (r) =>
      r.root.findAll((n) => n.props && n.props.testID === 'the-notice').length > 0;

    // Nothing typed: no notice.
    assert.equal(hasNotice(renderTypeahead({ value: '', notice: noticeNode })), false);

    // Text in the box and zero suggestions: the notice still shows, and
    // does not need the input to be focused.
    const r = renderTypeahead({ value: 'irving', notice: noticeNode, suggestions: [] });
    assert.equal(hasNotice(r), true);
    assert.equal(findSuggestionRows(r).length, 0);
  });

  it('fires onClear when the box is emptied', () => {
    let cleared = 0;
    const r = renderTypeahead({ value: 'irv', onClear: () => { cleared += 1; } });
    TestRenderer.act(() => findInput(r).props.onChangeText('ir'));
    assert.equal(cleared, 0);
    TestRenderer.act(() => findInput(r).props.onChangeText(''));
    assert.equal(cleared, 1);
    TestRenderer.act(() => findInput(r).props.onChangeText('   '));
    assert.equal(cleared, 2);
  });

  it('forwards typed text via onChange', () => {
    const onChange = mock.fn();
    const renderer = renderTypeahead({ onChange });
    const input = findInput(renderer);
    TestRenderer.act(() => {
      input.props.onChangeText('phoebe');
    });
    assert.equal(onChange.mock.callCount(), 1);
    assert.equal(onChange.mock.calls[0].arguments[0], 'phoebe');
  });
});
