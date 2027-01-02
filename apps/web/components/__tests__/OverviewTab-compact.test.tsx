/**
 * OverviewTab under 600 wide: the action bar, the "Show actions" sheet,
 * and focus handing over from the sheet to the delete confirm.
 */
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';

mock.module('../../lib/trpc', { namedExports: {
  trpc: {
    useUtils: () => ({}),
    schedule: { forShow: { useQuery: () => ({ data: null }) }, setDeliveryReminder: { useMutation: () => ({}) } },
  },
} });
let OverviewTab: typeof import('../show-tabs/OverviewTab').OverviewTab;
let DeleteShowConfirmModal: typeof import('../show-tabs/DeleteShowConfirmModal').DeleteShowConfirmModal;
before(async () => {
  ({ OverviewTab } = await import('../show-tabs/OverviewTab'));
  ({ DeleteShowConfirmModal } = await import('../show-tabs/DeleteShowConfirmModal'));
});

const originalMatchMedia = window.matchMedia;

/** Every (min-width: …) query fails: the compact width class. */
function stubCompact() {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(stubCompact);
afterEach(() => {
  cleanup();
  window.matchMedia = originalMatchMedia;
});

function Harness({
  toggles,
  dayArrived = true,
  ticketUrl,
}: {
  toggles: string[];
  dayArrived?: boolean;
  ticketUrl?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<'sold_out' | 'cancelled' | null>(null);
  return (
    <>
      <OverviewTab
        showId="s1"
        isPast={false}
        state="ticketed"
        cells={[]}
        lineup={[]}
        onMarkWent={dayArrived ? () => {} : undefined}
        ticketUrl={ticketUrl}
        onEdit={() => {}}
        onAddToCalendarHref="/api/calendar/s1.ics"
        onDelete={() => setConfirming(true)}
        ticketStatus={status}
        onToggleTicketStatus={(s) => {
          toggles.push(s);
          setStatus((cur) => (cur === s ? null : s));
        }}
      />
      {confirming && (
        <DeleteShowConfirmModal
          showName="Taylor Swift"
          deleting={false}
          onConfirm={() => {}}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

describe('OverviewTab, compact', () => {
  it('shows the action bar instead of the Actions card', () => {
    const { getByTestId, queryByTestId } = render(<Harness toggles={[]} />);
    assert.ok(getByTestId('show-action-bar'));
    assert.equal(queryByTestId('show-section-actions'), null);
    // Secondary actions wait behind More.
    assert.equal(queryByTestId('action-delete-show'), null);
  });

  it('makes Tickets the main button until the day of the show', () => {
    const url = 'https://www.ticketmaster.com/event/1';
    const { getByTestId, queryByTestId, rerender } = render(
      <Harness toggles={[]} dayArrived={false} ticketUrl={url} />,
    );
    assert.equal(queryByTestId('action-mark-went'), null);
    assert.equal(getByTestId('action-open-tickets').getAttribute('href'), url);
    assert.match(getByTestId('action-open-tickets').className, /dbk-btn--ink/);
    rerender(<Harness toggles={[]} ticketUrl={url} />);
    assert.equal(getByTestId('action-mark-went').textContent, 'I went');
    assert.match(getByTestId('action-open-tickets').className, /dbk-btn--soft/);
  });

  it('Delete from the sheet leaves focus on Cancel in the confirm', async () => {
    const { getByTestId } = render(<Harness toggles={[]} />);
    // A tap or Enter leaves focus on More; the sheet's Modal records it as
    // the opener and hands focus back to it when the sheet closes.
    getByTestId('show-actions-more').focus();
    fireEvent.click(getByTestId('show-actions-more'));
    await act(async () => {
      fireEvent.click(getByTestId('action-delete-show'));
    });
    assert.equal(document.activeElement, getByTestId('delete-show-cancel'));
  });

  it('Add to calendar closes the sheet', () => {
    const { getByTestId, queryByTestId } = render(<Harness toggles={[]} />);
    fireEvent.click(getByTestId('show-actions-more'));
    const link = getByTestId('add-to-calendar');
    link.addEventListener('click', (e) => e.preventDefault());
    fireEvent.click(link);
    assert.equal(queryByTestId('add-to-calendar'), null);
  });

  it('sold out toggles through the sheet and flips its label', () => {
    const toggles: string[] = [];
    const { getByTestId } = render(<Harness toggles={toggles} />);
    fireEvent.click(getByTestId('show-actions-more'));
    assert.equal(getByTestId('action-mark-sold-out').textContent, 'Mark sold out');
    fireEvent.click(getByTestId('action-mark-sold-out'));
    fireEvent.click(getByTestId('show-actions-more'));
    assert.equal(getByTestId('action-mark-sold-out').textContent, 'Clear sold out');
    assert.equal(getByTestId('action-mark-sold-out').hasAttribute('aria-pressed'), false);
    assert.deepEqual(toggles, ['sold_out']);
  });
});
