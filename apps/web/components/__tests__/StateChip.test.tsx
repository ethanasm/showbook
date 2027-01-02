import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { cleanup, render } from '@testing-library/react';
import { StateChip } from '../design-system/StateChip';

describe('StateChip', () => {
  it('sits on the type scale, not a raw pixel size (CSS)', () => {
    const css = readFileSync(path.resolve(__dirname, '..', 'design-system', 'design-system.css'), 'utf8');
    const rule = /\.state-chip\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    assert.match(rule, /font-size:\s*var\(--fs-meta\)/);
    assert.match(rule, /border-radius:\s*var\(--r-pill\)/);
  });

  it('renders Have tickets for ticketed', () => {
    const { getByText } = render(<StateChip state="ticketed" />);
    const el = getByText('Have tickets');
    assert.match(el.className, /state-chip--ticketed/);
    cleanup();
  });

  it('renders Watching for watching', () => {
    const { getByText } = render(<StateChip state="watching" />);
    const el = getByText('Watching');
    assert.match(el.className, /state-chip--watching/);
    cleanup();
  });
});
