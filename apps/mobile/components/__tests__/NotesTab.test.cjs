/**
 * NotesTab saves: on a pause, on the way out, and never over newer typing or
 * under another show.
 */

require('./_setup-rn-mocks.cjs');

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const TestRenderer = require('react-test-renderer');

const { ThemeProvider } = require('../../lib/theme.ts');
const { NotesTab } = require('../show-tabs/NotesTab.tsx');

const saved = { status: 'saved', result: null, pendingId: 'p' };

function mount(first) {
  let renderer;
  const tree = (props) =>
    React.createElement(
      ThemeProvider,
      null,
      React.createElement(NotesTab, { isPast: true, ...props }),
    );
  TestRenderer.act(() => {
    renderer = TestRenderer.create(tree(first));
  });
  const input = () =>
    renderer.root.findAll((n) => n.props.testID === 'show-notes-textarea' && n.props.onChangeText)[0];
  return {
    input,
    type: (text) => TestRenderer.act(() => input().props.onChangeText(text)),
    update: (props) => TestRenderer.act(() => renderer.update(tree(props))),
    unmount: () => TestRenderer.act(() => renderer.unmount()),
  };
}

describe('NotesTab', () => {
  it('saves what was typed when the user leaves before the pause is up', async () => {
    const calls = [];
    const t = mount({ notes: '', onSave: async (n) => (calls.push(n), saved) });
    await t.type('Best encore');
    await t.unmount();
    assert.deepEqual(calls, ['Best encore']);
  });

  it('keeps a draft with its show when another show takes its place', async () => {
    const calls = [];
    const show = (key, notes) => ({
      key,
      notes,
      onSave: async (n) => (calls.push([key, n]), saved),
    });
    const t = mount(show('one', ''));
    await t.type('About show one');
    await t.update(show('two', 'About show two'));
    assert.deepEqual(calls, [['one', 'About show one']]);
    assert.equal(t.input().props.value, 'About show two');
    await t.unmount();
    assert.equal(calls.length, 1);
  });

  it('ignores an older copy that arrives while a save is on its way', async () => {
    let answer;
    const onSave = () => new Promise((resolve) => (answer = resolve));
    const t = mount({ notes: 'a', onSave });
    await t.type('a b');
    await TestRenderer.act(async () => new Promise((r) => setTimeout(r, 650)));
    await t.update({ notes: 'a b', onSave });
    await t.update({ notes: 'a', onSave });
    assert.equal(t.input().props.value, 'a b');
    await TestRenderer.act(async () => answer(saved));
    await t.update({ notes: 'from the website', onSave });
    assert.equal(t.input().props.value, 'from the website');
    await t.unmount();
  });

  it('does not wipe typing when a newer copy loads', async () => {
    const onSave = async () => saved;
    const t = mount({ notes: '', onSave });
    await t.type('half a sen');
    await t.update({ notes: 'from the website', onSave });
    assert.equal(t.input().props.value, 'half a sen');
    await t.unmount();
  });
});
