import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const css = readFileSync(path.resolve(__dirname, '..', 'design-system', 'design-system.css'), 'utf8');

function tracks(selector: string): number {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
  const cols = /grid-template-columns:\s*([^;]+);/.exec(body)?.[1] ?? '';
  return cols.trim() === '' ? 0 : cols.trim().split(/\s+/).length;
}

describe('ShowRow layout (CSS)', () => {
  // The lean row renders six cells: bar, thumb, date, show, venue, state.
  // On the nine-track base grid its venue and state fell into collapsed fr
  // tracks and overlapped wherever it rendered outside the Shows table.
  it('gives the lean row its own six-track grid outside the Shows table', () => {
    assert.equal(tracks('.show-row'), 9);
    assert.equal(tracks('.show-row--lean'), 6);
    assert.equal(tracks('.shows-list-table .show-row--lean'), 6);
  });
});
