import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { useState } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Modal } from '../design-system/Modal';

afterEach(() => cleanup());

function Harness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Modal
          title="Edit seat"
          onClose={() => {
            setOpen(false);
            onClose?.();
          }}
        >
          <input aria-label="Seat" />
          <button type="button">Save</button>
        </Modal>
      )}
    </div>
  );
}

function AutoFocusHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Modal title="Auto" onClose={() => setOpen(false)}>
          <input aria-label="Seat" autoFocus />
        </Modal>
      )}
    </div>
  );
}

describe('Modal', () => {
  it('returns focus to the opener even when a child uses autoFocus', () => {
    const { getByRole, queryByRole } = render(<AutoFocusHarness />);
    const opener = getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const input = getByRole('textbox', { name: 'Seat' });
    assert.equal(document.activeElement, input);
    fireEvent.keyDown(getByRole('dialog'), { key: 'Escape' });
    assert.equal(queryByRole('dialog'), null);
    assert.equal(document.activeElement, opener);
  });

  it('follows the spec widths: md 560 then 620 from 900, lg 760, full-height sheet in compact (CSS)', () => {
    const css = readFileSync(path.resolve(__dirname, '..', 'design-system', 'datebook.css'), 'utf8');
    assert.match(css, /\.dbk-modal--md\s*\{\s*max-width:\s*560px/);
    assert.match(css, /@media \(min-width:\s*900px\)\s*\{\s*\.dbk-modal--md\s*\{\s*max-width:\s*620px;\s*\}\s*\.dbk-modal--lg\s*\{\s*max-width:\s*760px/);
    assert.match(css, /max-width:\s*599px\)\s*\{[^@]*height:\s*calc\(100dvh/);
    assert.match(css, /safe-area-inset-bottom/);
  });

  it('renders a labelled modal dialog', () => {
    const { getByRole } = render(
      <Modal title="Hello" onClose={() => {}}>
        body
      </Modal>,
    );
    const dialog = getByRole('dialog', { name: 'Hello' });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
  });

  it('moves focus inside on open and restores it to the opener on close', () => {
    const { getByRole, queryByRole } = render(<Harness />);
    const opener = getByRole('button', { name: 'Open' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = getByRole('dialog');
    assert.ok(dialog.contains(document.activeElement));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    assert.equal(queryByRole('dialog'), null);
    assert.equal(document.activeElement, opener);
  });

  it('Escape calls onClose', () => {
    let closed = 0;
    const { getByRole } = render(
      <Modal title="x" onClose={() => closed++}>
        y
      </Modal>,
    );
    fireEvent.keyDown(getByRole('dialog'), { key: 'Escape' });
    assert.equal(closed, 1);
  });

  it('traps Tab and Shift+Tab inside the dialog', () => {
    const { getByRole } = render(
      <Modal title="Trap" onClose={() => {}}>
        <input aria-label="Seat" />
        <button type="button">Save</button>
      </Modal>,
    );
    const dialog = getByRole('dialog');
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]:not([tabindex="-1"])'),
    );
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    assert.equal(document.activeElement, first);
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    assert.equal(document.activeElement, last);
  });

  it('closes from the close button and the backdrop, not from clicks inside', () => {
    let closed = 0;
    const { getByRole, getByTestId } = render(
      <Modal title="x" onClose={() => closed++}>
        <p>inside</p>
      </Modal>,
    );
    fireEvent.click(getByRole('dialog'));
    assert.equal(closed, 0);
    fireEvent.click(getByRole('button', { name: 'Close' }));
    assert.equal(closed, 1);
    fireEvent.click(getByTestId('modal-backdrop'));
    assert.equal(closed, 2);
  });

  it('does not let a backdrop click bubble through the portal to ancestors', () => {
    let closed = 0;
    let ancestorClicks = 0;
    const { getByTestId } = render(
      <div onClick={() => ancestorClicks++}>
        <Modal title="x" onClose={() => closed++}>
          <p>inside</p>
        </Modal>
      </div>,
    );
    fireEvent.click(getByTestId('modal-backdrop'));
    assert.equal(closed, 1);
    assert.equal(ancestorClicks, 0);
  });

  it('locks body scroll while open and releases it after', () => {
    const { unmount } = render(
      <Modal title="x" onClose={() => {}}>
        y
      </Modal>,
    );
    assert.equal(document.body.style.overflow, 'hidden');
    unmount();
    assert.equal(document.body.style.overflow, '');
  });

  it('exposes md and lg sizes', () => {
    const { getByRole, rerender } = render(
      <Modal title="x" onClose={() => {}}>
        y
      </Modal>,
    );
    assert.match(getByRole('dialog').className, /dbk-modal--md/);
    rerender(
      <Modal title="x" size="lg" onClose={() => {}}>
        y
      </Modal>,
    );
    assert.match(getByRole('dialog').className, /dbk-modal--lg/);
  });

  it('is a bottom sheet under 600 and centred otherwise (CSS)', () => {
    const css = readFileSync(
      path.resolve(__dirname, '..', 'design-system', 'datebook.css'),
      'utf8',
    );
    assert.match(css, /@media \(max-width:\s*599px\)\s*\{[^@]*\.dbk-modal/);
  });
});
