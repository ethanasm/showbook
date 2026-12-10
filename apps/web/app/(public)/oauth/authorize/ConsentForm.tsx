'use client';

import { useState } from 'react';

// Posts the decision to /api/oauth/authorize and follows the returned
// redirect. A plain form POST can't be used: the CSP's `form-action 'self'`
// blocks the cross-origin redirect back to the client.
export function ConsentForm({
  params,
  errorOnly = false,
}: {
  params: Record<string, string | undefined>;
  errorOnly?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(approve: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ params, approve }),
      });
      const body = (await res.json().catch(() => ({}))) as { redirectTo?: string; error?: string };
      if (body.redirectTo) {
        window.location.assign(body.redirectTo);
        return;
      }
      setError(body.error ?? 'Something went wrong. Try connecting again from your app.');
    } catch {
      setError('Network error. Try again.');
    }
    setBusy(false);
  }

  return (
    <div className="mcp-consent__actions">
      {error ? (
        <p className="mcp-consent__error" role="alert">
          {error}
        </p>
      ) : null}
      {errorOnly ? (
        <button type="button" className="mcp-consent__btn" disabled={busy} onClick={() => decide(false)}>
          Return to the app
        </button>
      ) : (
        <>
          <button
            type="button"
            className="mcp-consent__btn mcp-consent__btn--primary"
            disabled={busy}
            onClick={() => decide(true)}
          >
            Approve
          </button>
          <button type="button" className="mcp-consent__btn" disabled={busy} onClick={() => decide(false)}>
            Deny
          </button>
        </>
      )}
    </div>
  );
}
