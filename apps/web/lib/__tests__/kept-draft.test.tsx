import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useRef, useState } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useKeepInDraft, useKeptDraft } from '../kept-draft';

afterEach(cleanup);

function Form({ off = false }: { off?: boolean }) {
  const draft = useKeptDraft(off);
  const [title, setTitle] = useState(() => draft.get('title', ''));
  const id = useRef(draft.ref<string | null>('id', null));
  useKeepInDraft(draft, { title, id });
  return (
    <>
      <input aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <button onClick={() => (id.current = 'made')}>Send</button>
      <button onClick={() => (draft.done = true)}>Saved</button>
      <output>{`${draft.restored} ${id.current}`}</output>
    </>
  );
}

/** Opens the form from a link, or by going back to a place in the history. */
function open(place: unknown = null, off = false) {
  window.history.replaceState(place, '', '/add');
  return render(<Form off={off} />);
}
const type = (form: ReturnType<typeof open>, value: string) =>
  fireEvent.change(form.getByLabelText('Title'), { target: { value } });
const read = (form: ReturnType<typeof open>) => [
  (form.getByLabelText('Title') as HTMLInputElement).value,
  form.getByRole('status').textContent,
];

describe('a kept draft', () => {
  it('comes back with Back, refs included', () => {
    const form = open();
    const place = window.history.state;
    type(form, 'Golden Hour');
    fireEvent.click(form.getByText('Send'));
    form.unmount();
    const back = open(place);
    assert.deepEqual(read(back), ['Golden Hour', 'true made']);
    // And again, with what was typed since.
    type(back, 'Golden Hour II');
    back.unmount();
    assert.deepEqual(read(open(place)), ['Golden Hour II', 'true made']);
  });

  it('is gone when the form is opened from a link', () => {
    const form = open();
    const place = window.history.state;
    type(form, 'Golden Hour');
    form.unmount();
    const fresh = open();
    assert.deepEqual(read(fresh), ['', 'false null']);
    fresh.unmount();
    // The older place no longer has anything to come back to.
    assert.deepEqual(read(open(place)), ['', 'false null']);
  });

  it('marks its place again when something else took the mark', () => {
    const form = open();
    type(form, 'Golden Hour');
    window.history.replaceState(null, '', '/add');
    fireEvent.click(document.body);
    const place = window.history.state;
    form.unmount();
    assert.deepEqual(read(open(place)), ['Golden Hour', 'true null']);
  });

  it('is dropped when the save finishes after the person left', () => {
    const form = open();
    const place = window.history.state;
    type(form, 'Golden Hour');
    const saved = form.getByText('Saved');
    const finish = (saved as HTMLButtonElement & Record<string, { onClick: () => void }>)[
      Object.keys(saved).find((key) => key.startsWith('__reactProps'))!
    ]!.onClick;
    form.unmount();
    finish();
    assert.deepEqual(read(open(place)), ['', 'false null']);
  });

  it('is dropped once saved, and never kept while off', () => {
    const form = open();
    const place = window.history.state;
    type(form, 'Golden Hour');
    fireEvent.click(form.getByText('Saved'));
    form.unmount();
    const again = open(place);
    assert.deepEqual(read(again), ['', 'false null']);
    again.unmount();

    const editing = open(null, true);
    assert.equal(window.history.state, null);
    type(editing, 'Edit');
    editing.unmount();
    assert.deepEqual(read(open(null, true)), ['', 'false null']);
  });
});
