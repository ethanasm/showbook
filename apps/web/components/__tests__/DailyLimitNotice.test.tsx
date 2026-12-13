import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, render } from '@testing-library/react';
import { DailyLimitNotice } from '../DailyLimitNotice';

const RESET = '2026-12-13T00:00:00.000Z';

describe('DailyLimitNotice', () => {
  afterEach(() => cleanup());

  it('is a status region with a stable test id', () => {
    const { getByTestId, getByRole } = render(
      <DailyLimitNotice limit={{ limit: 'places', resetsAt: RESET }} />,
    );
    const notice = getByTestId('daily-limit-notice');
    assert.equal(getByRole('status'), notice);
    assert.equal(notice.getAttribute('data-limit'), 'places');
    assert.equal(notice.classList.contains('dln--compact'), false);
  });

  it('says what is paused and until when', () => {
    const { getByText } = render(<DailyLimitNotice limit={{ limit: 'places', resetsAt: RESET }} />);
    assert.ok(getByText('Daily limit reached'));
    assert.ok(getByText(/^Venue search is paused until .+\.$/));
  });

  it('has a compact variant and takes a hint and a class name', () => {
    const { getByTestId } = render(
      <DailyLimitNotice
        compact
        className="extra"
        limit={{ limit: 'ai', resetsAt: RESET }}
        hint="You can still fill in the form by hand."
      />,
    );
    const notice = getByTestId('daily-limit-notice');
    assert.equal(notice.classList.contains('dln--compact'), true);
    assert.equal(notice.classList.contains('extra'), true);
    assert.match(
      notice.textContent ?? '',
      /AI-assisted features are paused until .+\. You can still fill in the form by hand\./,
    );
  });
});
