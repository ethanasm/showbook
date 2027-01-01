import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { act, cleanup, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { renderClock, useHydrated } from '../useHydrated';

const seen: boolean[] = [];
function Probe() {
  const hydrated = useHydrated();
  seen.push(hydrated);
  return <span>{hydrated ? 'browser' : 'server'}</span>;
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  seen.length = 0;
});

describe('useHydrated', () => {
  it('hydrates with the server answer, then switches', () => {
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(<Probe />);
    assert.equal(container.textContent, 'server');
    seen.length = 0;

    const errors: unknown[] = [];
    act(() => {
      render(<Probe />, { container, hydrate: true, onRecoverableError: (e) => errors.push(e) });
    });
    assert.equal(seen[0], false);
    assert.equal(container.textContent, 'browser');
    assert.deepEqual(errors, []);
  });

  it('is true at once when there is no server HTML to match', () => {
    render(<Probe />);
    assert.ok(!seen.includes(false), seen.join(','));
  });
});

describe('renderClock', () => {
  it('is the served day, in any time zone, until the page has hydrated', () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ['UTC', 'Pacific/Pago_Pago', 'Pacific/Kiritimati']) {
        process.env.TZ = tz;
        const d = renderClock(false, '2027-01-01');
        assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2027, 0, 1, 12], tz);
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('is the real time afterwards', () => {
    const before = Date.now();
    const now = renderClock(true, '2001-01-01').getTime();
    assert.ok(now >= before && now <= Date.now());
  });
});
