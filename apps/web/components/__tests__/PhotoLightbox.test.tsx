/** Full-size photo lightbox: opens, navigates, traps focus, and closes cleanly. */

import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { PhotoLightbox, type LightboxPhoto } from '../media/PhotoLightbox';

afterEach(cleanup);

const PHOTOS: LightboxPhoto[] = [
  { id: 'p1', urls: { card: '/p1-card.webp', full: '/p1-full.webp' }, label: '42 KB' },
  { id: 'p2', urls: { card: '/p2-card.webp', full: '/p2-full.webp' }, label: '88 KB' },
];

function Harness({ photos = PHOTOS }: { photos?: LightboxPhoto[] }) {
  const [index, setIndex] = useState<number | null>(null);
  return (
    <div>
      {photos.map((p, i) => (
        <button
          key={p.id}
          type="button"
          data-testid={`open-${p.id}`}
          onClick={() => setIndex(i)}
        >
          Open {p.id}
        </button>
      ))}
      {index !== null && (
        <PhotoLightbox
          photos={photos}
          activeIndex={index}
          onChangeIndex={setIndex}
          onClose={() => setIndex(null)}
        />
      )}
    </div>
  );
}

describe('PhotoLightbox', () => {
  it('opens full-size photo and closes with Escape, restoring focus to opener', () => {
    const { getByTestId, queryByTestId, getByRole } = render(
      <Harness photos={[PHOTOS[0]!]} />,
    );
    const trigger = getByTestId('open-p1');
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = getByRole('dialog');
    assert.ok(dialog);
    const img = dialog.querySelector('img');
    assert.equal(img?.getAttribute('src'), '/p1-full.webp');
    assert.equal(document.activeElement, getByTestId('photo-lightbox-close'));
    assert.equal(queryByTestId('photo-lightbox-prev'), null);
    assert.equal(queryByTestId('photo-lightbox-next'), null);

    fireEvent.keyDown(dialog, { key: 'Escape' });
    assert.equal(queryByTestId('photo-lightbox'), null);
    assert.equal(document.activeElement, trigger);
  });

  it('navigates between photos with buttons and arrow keys, traps Tab, and closes on backdrop click', () => {
    const { getByTestId, queryByTestId, getByRole } = render(<Harness />);
    fireEvent.click(getByTestId('open-p1'));

    const dialog = getByRole('dialog');
    assert.equal(dialog.querySelector('img')?.getAttribute('src'), '/p1-full.webp');
    assert.match(dialog.textContent ?? '', /1 \/ 2/);

    fireEvent.click(getByTestId('photo-lightbox-next'));
    assert.equal(dialog.querySelector('img')?.getAttribute('src'), '/p2-full.webp');
    assert.match(dialog.textContent ?? '', /2 \/ 2/);

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    assert.equal(dialog.querySelector('img')?.getAttribute('src'), '/p1-full.webp');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    assert.equal(dialog.querySelector('img')?.getAttribute('src'), '/p2-full.webp');

    // Shift+Tab from first focusable wraps to last, Tab from last wraps to first.
    const closeBtn = getByTestId('photo-lightbox-close');
    const nextBtn = getByTestId('photo-lightbox-next');
    closeBtn.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, nextBtn);
    fireEvent.keyDown(dialog, { key: 'Tab' });
    assert.equal(document.activeElement, closeBtn);

    // Clicking backdrop closes.
    fireEvent.click(getByTestId('photo-lightbox'));
    assert.equal(queryByTestId('photo-lightbox'), null);
  });

  it('closes on the dark area beside the photo, but not on the photo', () => {
    const { getByTestId, queryByTestId, getByRole } = render(<Harness />);
    fireEvent.click(getByTestId('open-p1'));
    fireEvent.click(getByRole('dialog').querySelector('img')!);
    assert.ok(queryByTestId('photo-lightbox'));
    fireEvent.click(getByRole('dialog').querySelector('.media-lightbox__stage')!);
    assert.equal(queryByTestId('photo-lightbox'), null);
  });

  it('asks for new links when one has expired, and shows the photo when they arrive', () => {
    let errors = 0;
    const viewer = (full: string, refreshing: boolean) => (
      <PhotoLightbox
        photos={[{ id: 'p1', urls: { card: '/c.webp', full } }]}
        activeIndex={0}
        onChangeIndex={() => {}}
        onClose={() => {}}
        refreshing={refreshing}
        onLoadError={() => { errors += 1; }}
      />
    );
    const { getByRole, rerender } = render(viewer('/old.webp', false));
    fireEvent.error(getByRole('dialog').querySelector('img')!);
    assert.equal(errors, 1);
    assert.match(getByRole('dialog').textContent ?? '', /can’t be shown/);

    rerender(viewer('/old.webp', true));
    assert.match(getByRole('dialog').textContent ?? '', /Loading photo/);

    rerender(viewer('/new.webp', false));
    assert.equal(getByRole('dialog').querySelector('img')?.getAttribute('src'), '/new.webp');
  });
});
