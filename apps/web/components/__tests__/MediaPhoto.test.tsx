/** Gallery photos: ready-made sizes, phone originals, and HEIC conversion. */

import { StrictMode } from 'react';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

let heic = true;
let gate: Promise<void> | undefined;
const conversions: string[] = [];
mock.module('heic-to', {
  namedExports: {
    isHeic: async () => heic,
    heicTo: async ({ type }: { type: string }) => {
      conversions.push(type);
      await gate;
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
  gate = undefined;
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

  it('prefers the full-size image in full variant, falling back to source', () => {
    const first = render(
      <MediaPhoto
        assetId="a1"
        urls={{ card: '/card.webp', full: '/full.webp', source: '/orig.jpg' }}
        variant="full"
        alt="Full show photo"
      />,
    );
    const fullImg = first.container.querySelector('img')!;
    assert.equal(fullImg.getAttribute('src'), '/full.webp');
    assert.equal(fullImg.getAttribute('alt'), 'Full show photo');
    first.unmount();

    const second = render(
      <MediaPhoto
        assetId="a2"
        urls={{ card: '/card.webp', source: '/orig.jpg' }}
        variant="full"
      />,
    );
    assert.equal(second.container.querySelector('img')!.getAttribute('src'), '/orig.jpg');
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

  it('tries again when a refetch brings a new link', () => {
    const { container, rerender } = render(<MediaPhoto assetId="a1" urls={{ card: '/expired' }} />);
    fireEvent.error(container.querySelector('img')!);
    assert.equal(container.querySelector('img'), null);
    rerender(<MediaPhoto assetId="a1" urls={{ card: '/fresh' }} />);
    assert.equal(container.querySelector('img')!.getAttribute('src'), '/fresh');
  });

  it('converts a photo that failed before React was listening', async () => {
    const proto = HTMLImageElement.prototype;
    const real = Object.getOwnPropertyDescriptor(proto, 'complete')!;
    Object.defineProperty(proto, 'complete', { configurable: true, get: () => true });
    try {
      const { container } = render(
        <StrictMode>
          <MediaPhoto assetId="a1" urls={{ source: '/p.heic' }} />
        </StrictMode>,
      );
      await waitFor(() =>
        assert.equal(container.querySelector('img')?.getAttribute('src'), 'blob:photo'),
      );
    } finally {
      Object.defineProperty(proto, 'complete', real);
    }
  });

  it('converts one photo at a time, and skips one that left the page', async () => {
    let open!: () => void;
    gate = new Promise((resolve) => (open = resolve));
    const views = ['a', 'b', 'c'].map((id) => {
      const view = render(<MediaPhoto assetId={id} urls={{ source: `/${id}.heic` }} />);
      fireEvent.error(view.container.querySelector('img')!);
      return view;
    });
    await waitFor(() => assert.equal(conversions.length, 1));
    assert.deepEqual(requests, ['/api/media/original/a']);
    views[1]!.unmount();
    open();
    await waitFor(() =>
      assert.equal(views[2]!.container.querySelector('img')?.getAttribute('src'), 'blob:photo'),
    );
    assert.deepEqual(requests, ['/api/media/original/a', '/api/media/original/c']);
  });

  it('gives up on a conversion that hangs, so the next photo still loads', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    gate = new Promise(() => {});
    const stuck = render(<MediaPhoto assetId="a" urls={{ source: '/a.heic' }} />);
    fireEvent.error(stuck.container.querySelector('img')!);
    const settle = () => act(async () => { for (let i = 0; i < 50; i++) await new Promise(setImmediate); });
    await settle();
    assert.equal(conversions.length, 1);
    gate = undefined;
    t.mock.timers.tick(60_000);
    await settle();
    stuck.getByText(/can’t be shown/);
    const next = render(<MediaPhoto assetId="b" urls={{ source: '/b.heic' }} />);
    fireEvent.error(next.container.querySelector('img')!);
    await settle();
    assert.equal(next.container.querySelector('img')?.getAttribute('src'), 'blob:photo');
  });
});
