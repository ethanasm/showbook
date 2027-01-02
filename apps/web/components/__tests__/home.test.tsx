/** Home's rows and its setup steps. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { GetStartedCard } from '../home/GetStartedCard';
import { HomeRow } from '../home/HomeRow';

afterEach(cleanup);

describe('HomeRow', () => {
  const base = { showId: 's1', kind: 'concert', title: 'Golden Hour', detail: 'Greek Theatre · Berkeley', testId: 'row' } as const;

  it('is one link to the show that says the date, place and status', () => {
    const { getByTestId } = render(<HomeRow {...base} state="ticketed" date="2027-02-20" />);
    const row = getByTestId('row');
    assert.equal(row.getAttribute('href'), '/shows/s1');
    assert.match(row.getAttribute('aria-label')!, /^Golden Hour, Sat, Feb 20, 2027, Greek Theatre · Berkeley, Have tickets$/);
    assert.match(row.textContent!, /Feb20Golden Hour/);
  });

  it('says Missed or Sold in place of Attended, at every width', () => {
    const { getByTestId } = render(<HomeRow {...base} state="past" attendance="missed" date="2026-02-20" />);
    assert.match(getByTestId('row').getAttribute('aria-label')!, /Berkeley, Missed$/);
    assert.ok(getByTestId('row').querySelector('.hm-row__status-text--always'));
  });

  it('says so when there is no date yet', () => {
    const { getByTestId } = render(<HomeRow {...base} state="watching" date={null} />);
    assert.match(getByTestId('row').getAttribute('aria-label')!, /No date yet, .*Watching$/);
    assert.match(getByTestId('row').textContent!, /^TBD/);
  });
});

describe('GetStartedCard', () => {
  it('links the steps left, ticks the ones done and can be dismissed', () => {
    let dismissed = 0;
    const { getByTestId, getByRole } = render(
      <GetStartedCard
        onDismiss={() => dismissed++}
        steps={[
          { id: 'add', label: 'Add your first show', done: true, href: '/add' },
          { id: 'follow', label: 'Follow an artist or venue', done: false, href: '/discover' },
        ]}
      />,
    );
    assert.equal(getByTestId('get-started-progress').textContent, '1 of 2');
    assert.equal(getByTestId('get-started-step-add').getAttribute('href'), null);
    assert.match(getByTestId('get-started-step-add').textContent!, /\(done\)/);
    assert.equal(getByTestId('get-started-step-follow').getAttribute('href'), '/discover');
    fireEvent.click(getByRole('button', { name: 'Dismiss get started' }));
    assert.equal(dismissed, 1);
  });
});
