/** Gallery photos: ready-made sizes, phone originals, and HEIC conversion. */

import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';

let heic = true;
const conversions: string[] = [];
mock.module('heic-to', {
  namedExports: {
    isHeic: async () => heic,
    heicTo: async ({ type }: { type: string }) => {
      conversions.push(type);
      return new Blob(['jpeg'], { type });
    },
  },
});

const realFetch = globalThis.fetch;
const { createObjectURL, revokeObjectURL } = URL;
let requests: string[] = [];
let status = 200;
const revoked: string[] = [];
let MediaPhoto: typeof import('../media/MediaPhoto').MediaPhoto;

before(async () => {
  ({ MediaPhoto } = await import('../media/MediaPhoto'));
  globalThis.fetch = (async (url: string) => {
    requests.push(url);
    return new Response('bytes', { status });
  }) as unknown as typeof fetch;
  URL.createObjectURL = () => 'blob:photo';
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
});
after(() => {
  globalThis.fetch = realFetch;
  Object.assign(URL, { createObjectURL, revokeObjectURL });
});
beforeEach(() => {
  cleanup();
  heic = true;
  status = 200;
  requests = [];
  conversions.length = 0;
  revoked.length = 0;
});

const show = (urls: Record<string, string>) => {
  const view = render(<MediaPhoto assetId="a1" urls={urls} />);
  return { ...view, img: () => view.container.querySelector('img') };
};

describe('MediaPhoto', () => {
  it('uses the ready-made size when there is one, and never the original', async () => {
    const { img, getByText } = show({ card: '/card.webp', source: '/p.heic' });
    assert.equal(img()!.getAttribute('src'), '/card.webp');
    fireEvent.error(img()!);
    getByText(/can’t be shown/);
    assert.deepEqual(requests, []);
  });

  it('shows a phone photo as it is where the browser can', () => {
    const { img } = show({ source: '/p.jpg' });
    assert.equal(img()!.getAttribute('src'), '/p.jpg');
    assert.deepEqual(requests, []);
  });

  it('converts a HEIC the browser can’t draw, and frees it afterwards', async () => {
    const { img, unmount } = show({ source: '/p.heic' });
    fireEvent.error(img()!);
    await waitFor(() => assert.equal(img()?.getAttribute('src'), 'blob:photo'));
    assert.deepEqual(requests, ['/api/media/original/a1']);
    assert.deepEqual(conversions, ['image/jpeg']);
    unmount();
    assert.deepEqual(revoked, ['blob:photo']);
  });

  it('shows the original unconverted when it is not HEIC (an expired link)', async () => {
    heic = false;
    const { img } = show({ source: '/p.jpg' });
    fireEvent.error(img()!);
    await waitFor(() => assert.equal(img()?.getAttribute('src'), 'blob:photo'));
    assert.deepEqual(conversions, []);
  });

  it('says so when the photo can’t be loaded, converted or found', async () => {
    status = 502;
    const failed = show({ source: '/p.heic' });
    fireEvent.error(failed.img()!);
    await waitFor(() => failed.getByText(/can’t be shown/));
    cleanup();
    show({}).getByText(/can’t be shown/);
  });
});
