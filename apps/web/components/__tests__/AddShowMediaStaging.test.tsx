/**
 * Component tests for the Add page's media staging: adding photos and
 * videos, ignoring other files, removing a file, tagging performers in
 * a multi-artist lineup, and the preview thumbnails. Also covers the
 * per-performer setlist block that sits next to it.
 */

import { describe, it, beforeEach, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { singleMainSet, type PerformerSetlist } from '@showbook/shared';
import {
  AddShowMediaStaging,
  StagedMediaPreview,
  type StagedMediaItem,
} from '../media/AddShowMediaStaging';
import { PerformerSetlistBlock } from '../PerformerSetlistBlock';

mock.module('heic-to', { namedExports: { heicTo: async () => new Blob(['jpeg']) } });

const revoked: string[] = [];
const origCreate = URL.createObjectURL;
const origRevoke = URL.revokeObjectURL;
before(() => {
  let n = 0;
  URL.createObjectURL = () => `blob:${++n}`;
  URL.revokeObjectURL = (u: string) => {
    revoked.push(u);
  };
});
after(() => {
  URL.createObjectURL = origCreate;
  URL.revokeObjectURL = origRevoke;
});
beforeEach(() => {
  cleanup();
  revoked.length = 0;
});

function file(name: string, type: string, size = 2048) {
  return new File([new Uint8Array(size)], name, { type });
}

function item(id: string, f: File, extra: Partial<StagedMediaItem> = {}): StagedMediaItem {
  return { id, file: f, kind: 'photo', previewUrl: `blob:${id}`, performerNames: [], ...extra };
}

describe('AddShowMediaStaging', () => {
  it('makes the previews again when the list comes back with files in it', () => {
    let next: StagedMediaItem[] = [];
    render(<AddShowMediaStaging staged={[item('old', file('a.jpg', 'image/jpeg'))]} onChange={(n) => { next = n; }} />);
    assert.equal(next.length, 1);
    assert.match(next[0]!.previewUrl, /^blob:\d+$/);
  });

  it('converts a HEIC again, unless the list has gone by then', async () => {
    const heic = item('h', file('a.heic', 'image/heic'));
    const calls: StagedMediaItem[][] = [];
    function List() {
      const [staged, setStaged] = useState([heic]);
      return <AddShowMediaStaging staged={staged} onChange={(n) => { calls.push(n); setStaged(n); }} />;
    }
    render(<List />);
    assert.equal(calls[0]![0]!.previewUrl, '');
    await waitFor(() => assert.match(calls.at(-1)![0]!.previewUrl, /^blob:\d+$/));
    cleanup();

    calls.length = 0;
    render(<List />).unmount();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(calls.length, 1);
  });

  it('stages photos and videos, skipping other files, and tags a solo act', () => {
    let next: StagedMediaItem[] = [];
    const { getByTestId } = render(
      <AddShowMediaStaging staged={[]} onChange={(n) => { next = n; }} lineupNames={['Radiohead']} />,
    );
    fireEvent.change(getByTestId('add-show-photo-input'), {
      target: { files: [file('a.jpg', 'image/jpeg'), file('notes.txt', 'text/plain')] },
    });
    assert.equal(next.length, 1);
    assert.equal(next[0]!.kind, 'photo');
    assert.deepEqual(next[0]!.performerNames, ['Radiohead']);

    fireEvent.change(getByTestId('add-show-video-input'), {
      target: { files: [file('b.mp4', 'video/mp4')] },
    });
    assert.equal(next.length, 1);
    assert.equal(next[0]!.kind, 'video');
  });

  it('ignores a selection with nothing usable', () => {
    let calls = 0;
    const { getByTestId } = render(<AddShowMediaStaging staged={[]} onChange={() => { calls += 1; }} />);
    fireEvent.change(getByTestId('add-show-photo-input'), { target: { files: [file('x.txt', 'text/plain')] } });
    assert.equal(calls, 0);
  });

  it('opens the file pickers from the Photo and Video buttons', () => {
    const { getByRole, getByTestId } = render(<AddShowMediaStaging staged={[]} onChange={() => {}} />);
    let clicked = 0;
    (getByTestId('add-show-photo-input') as HTMLInputElement).click = () => { clicked += 1; };
    (getByTestId('add-show-video-input') as HTMLInputElement).click = () => { clicked += 1; };
    fireEvent.click(getByRole('button', { name: 'Photo' }));
    fireEvent.click(getByRole('button', { name: 'Video' }));
    assert.equal(clicked, 2);
  });

  it('lists staged files with sizes and removes one', () => {
    const staged = [item('1', file('big.jpg', 'image/jpeg', 3 * 1024 * 1024)), item('2', file('tiny.png', 'image/png', 12))];
    let next: StagedMediaItem[] = staged;
    const { getByText, getByRole } = render(<AddShowMediaStaging staged={staged} onChange={(n) => { next = n; }} />);
    assert.ok(getByText('big.jpg · 3 MB'));
    assert.ok(getByText('tiny.png · 12 B'));
    fireEvent.click(getByRole('button', { name: 'Remove media big.jpg' }));
    assert.deepEqual(next.map((s) => s.id), ['2']);
    assert.deepEqual(revoked, ['blob:1']);
  });

  it('tags and untags performers when the lineup has several', () => {
    const staged = [item('1', file('a.jpg', 'image/jpeg', 4096), { performerNames: ['Radiohead'] })];
    let next: StagedMediaItem[] = staged;
    const { getByRole } = render(
      <AddShowMediaStaging staged={staged} onChange={(n) => { next = n; }} lineupNames={['Radiohead', 'Portishead']} />,
    );
    const group = getByRole('group', { name: 'Who is in a.jpg' });
    const [rh, ph] = Array.from(group.querySelectorAll('button'));
    assert.equal(rh!.getAttribute('aria-pressed'), 'true');
    assert.equal(rh!.textContent, '✓ Radiohead');
    assert.equal(ph!.textContent, '+ Portishead');
    fireEvent.click(ph!);
    assert.deepEqual(next[0]!.performerNames, ['Radiohead', 'Portishead']);
    fireEvent.click(rh!);
    assert.deepEqual(next[0]!.performerNames, []);
  });

  it('revokes preview urls on unmount', () => {
    const staged = [item('1', file('a.jpg', 'image/jpeg'))];
    const { unmount } = render(<AddShowMediaStaging staged={staged} onChange={() => {}} />);
    unmount();
    assert.deepEqual(revoked, ['blob:1']);
  });
});

describe('StagedMediaPreview', () => {
  it('shows up to six thumbnails, decoding photos and videos', () => {
    const staged = [
      item('1', file('a.jpg', 'image/jpeg')),
      item('2', file('b.heic', 'image/heic'), { previewUrl: '' }),
      item('3', file('c.mp4', 'video/mp4'), { kind: 'video' }),
      ...['4', '5', '6', '7'].map((id) => item(id, file(`${id}.jpg`, 'image/jpeg'))),
    ];
    const { container, getByText } = render(<StagedMediaPreview staged={staged} />);
    assert.equal(container.querySelectorAll('.add-thumb').length, 6);
    assert.ok(getByText('Decoding…'));
    assert.equal(container.querySelectorAll('video').length, 1);
  });
});

describe('PerformerSetlistBlock', () => {
  const noop = async () => {};

  it('shows an editable textarea when there are no songs', () => {
    let changed: PerformerSetlist | null = null;
    const { getByLabelText, getByTestId } = render(
      <PerformerSetlistBlock
        performerName="Big Thief"
        setlist={null}
        loading={false}
        fetchingFor={{}}
        onFetch={noop}
        onChange={(n) => { changed = n; }}
      />,
    );
    assert.ok(getByTestId('setlist-block-big-thief'));
    fireEvent.change(getByLabelText('Setlist for Big Thief'), { target: { value: 'Paul\n\n Shark Smile ' } });
    assert.deepEqual(changed, singleMainSet(['Paul', 'Shark Smile']));
  });

  it('renders songs with notes and an encore, and fetches from setlist.fm', () => {
    let fetched = 0;
    const setlist: PerformerSetlist = {
      sections: [
        { kind: 'set', songs: [{ title: 'Airbag', note: 'acoustic' }, { title: 'Creep' }] },
        { kind: 'encore', songs: [{ title: 'Karma Police' }] },
      ],
    } as PerformerSetlist;
    const { getByText, getByTestId, queryByRole } = render(
      <PerformerSetlistBlock
        performerName="Radiohead"
        setlist={setlist}
        loading={false}
        fetchingFor={{}}
        onFetch={async () => { fetched += 1; }}
        onChange={() => {}}
      />,
    );
    assert.ok(getByText('Creep'));
    assert.ok(getByText('· acoustic'));
    assert.ok(getByTestId('setlist-block-encore-marker'));
    assert.equal(queryByRole('textbox'), null);
    fireEvent.click(getByTestId('search-setlist-radiohead'));
    assert.equal(fetched, 1);
  });

  it('disables the search button while fetching', () => {
    const { getByTestId, queryByRole } = render(
      <PerformerSetlistBlock
        performerName="Radiohead"
        setlist={null}
        loading={false}
        fetchingFor={{ Radiohead: true }}
        onFetch={noop}
        onChange={() => {}}
      />,
    );
    const btn = getByTestId('search-setlist-radiohead') as HTMLButtonElement;
    assert.ok(btn.disabled);
    assert.equal(btn.textContent, 'fetching...');
    assert.equal(queryByRole('textbox'), null);
  });
});
