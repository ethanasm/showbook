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

/** Opens the form at a URL, as a link or as the browser's Back. */
function open(url: string, back = false, off = false) {
  window.history.replaceState(null, '', url);
  if (back) window.dispatchEvent(new PopStateEvent('popstate'));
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
    const form = open('/add');
    type(form, 'Golden Hour');
    fireEvent.click(form.getByText('Send'));
    form.unmount();
    assert.deepEqual(read(open('/add', true)), ['Golden Hour', 'true made']);
  });

  it('is gone when the form is opened from a link, or Back leads elsewhere', () => {
    const form = open('/add');
    type(form, 'Golden Hour');
    form.unmount();
    const fresh = open('/add');
    assert.deepEqual(read(fresh), ['', 'false null']);
    type(fresh, 'Second');
    fresh.unmount();
    assert.deepEqual(read(open('/add?venueName=x', true)), ['', 'false null']);
  });

  it('is dropped once saved, and never kept while off', () => {
    const form = open('/add');
    type(form, 'Golden Hour');
    fireEvent.click(form.getByText('Saved'));
    form.unmount();
    const again = open('/add', true);
    assert.deepEqual(read(again), ['', 'false null']);
    again.unmount();

    const editing = open('/add?editId=1', false, true);
    type(editing, 'Edit');
    editing.unmount();
    assert.deepEqual(read(open('/add?editId=1', true, true)), ['', 'false null']);
  });
});
