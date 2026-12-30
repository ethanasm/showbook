"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { GMAIL_WARNING } from "@showbook/shared";
import { Button, Field, FieldInput, Modal } from "@/components/design-system";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { ExternalSourceDisclaimer } from "@/components/external-connection/ExternalSourceDisclaimer";
import { ImportTicketRow } from "./ImportTicketRow";
import type { BulkImportScanApi, BulkResult } from "./useBulkImportScan";
import "./shows-list.css";

interface BulkImportModalProps {
  scan: BulkImportScanApi;
  isDuplicate: (ticket: { headliner: string; date: string | null }) => boolean;
  gmailScanAccepted: boolean;
}

/**
 * Bulk-import review dialog shared by Gmail and setlist.fm.
 *
 * One of four phases shows at a time, driven by `scan` state:
 *   1. setlist.fm username form (no OAuth, a public profile lookup).
 *   2. Gmail consent step (disclaimer, then "Continue with Gmail", which
 *      opens the OAuth popup).
 *   3. Progress while scanning (Gmail streams per-message progress).
 *   4. A checkbox list of what was found, and "Add selected (N)".
 *
 * `GmailConsentModal` is a sibling: while `pendingGmailToken` is set the
 * parent stacks it on top to gate the first scan behind the Groq
 * disclosure (GDPR Art. 6 / Art. 28).
 */
export function BulkImportModal({ scan, isDuplicate, gmailScanAccepted }: BulkImportModalProps) {
  const {
    importSource,
    closeModal,
    oauthConsentStarted,
    loading,
    results,
    selected,
    adding,
    addedCount,
    addableCount,
    typedDates,
    setTypedDate,
    gmailAccessToken,
    setlistfmUsername, setSetlistfmUsername,
    error,
    dailyLimit,
    progress,
    startSetlistfmScan,
    startOauthPopup,
    toggleSelected,
    addSelected,
  } = scan;

  if (importSource === null) return null;

  const title = importSource === "gmail" ? "Import from Gmail" : "Import from setlist.fm";
  const processing = importSource === "gmail" && progress?.phase === "processing";

  const subtitle = loading
    ? importSource === "gmail"
      ? processing
        ? `Processing ${progress!.processed} of ${progress!.total} emails, ${progress!.found} tickets found.`
        : "Searching Gmail for ticket emails..."
      : "Fetching attended setlists..."
    : error
      ? error
      : results.length > 0
        ? `${results.length} ticket${results.length !== 1 ? "s" : ""} found${dailyLimit ? " before the scan stopped" : ""}, ${addableCount} selected.`
        : importSource === "gmail"
          ? dailyLimit
            ? "The scan stopped before it found any tickets."
            : gmailAccessToken
              ? "No tickets found"
              : oauthConsentStarted
                ? "Waiting for Gmail authorization..."
                : "Review what we'll store before connecting"
          : "Enter your setlist.fm username";

  const pct =
    processing && progress!.total > 0
      ? Math.round((progress!.processed / progress!.total) * 100)
      : null;

  return (
    <Modal title={title} onClose={closeModal}>
      <p className={`sl-imp__sub${error && !loading ? " sl-imp__sub--error" : ""}`} role="status">
        {subtitle}
      </p>

      {loading && (
        <div className="sl-imp__stack">
          {pct !== null && (
            <div
              className="sl-imp__progress"
              role="progressbar"
              aria-label="Emails processed"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
            >
              <span className="sl-imp__progress-fill" style={{ width: `${pct}%` }} />
            </div>
          )}
          <div className="sl-imp__loading">
            <Loader2 size={18} className="sl-imp__spin" aria-hidden="true" />
            <span>
              {importSource === "gmail"
                ? processing
                  ? `Processing ${progress!.processed} of ${progress!.total}, ${progress!.found} found`
                  : "Searching Gmail..."
                : "Fetching attended setlists from setlist.fm..."}
            </span>
          </div>
        </div>
      )}

      {/* Stopped by a daily limit: say so, and keep what was found. */}
      {!loading && dailyLimit && (
        <DailyLimitNotice
          limit={dailyLimit}
          hint={
            results.length > 0
              ? "The tickets found so far are listed below."
              : undefined
          }
        />
      )}

      {/* setlist.fm: a public username lookup, no OAuth. */}
      {importSource === "setlistfm" && !loading && results.length === 0 && (
        <form
          className="sl-imp__stack"
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = setlistfmUsername.trim();
            if (!trimmed) return;
            startSetlistfmScan(trimmed);
          }}
        >
          <div className="sl-imp__form-row">
            <Field label="Your setlist.fm username">
              <FieldInput
                type="text"
                value={setlistfmUsername}
                onChange={(e) => setSetlistfmUsername(e.target.value)}
                placeholder="e.g. yourname"
                autoFocus
              />
            </Field>
            <Button type="submit" variant="ink" disabled={!setlistfmUsername.trim()}>
              Fetch
            </Button>
          </div>
          <ExternalSourceDisclaimer source="setlistfm" />
        </form>
      )}

      {/* Gmail: say what we store before the OAuth popup opens. */}
      {importSource === "gmail" &&
        !oauthConsentStarted &&
        !loading &&
        results.length === 0 &&
        !gmailAccessToken && (
          <div className="sl-imp__stack">
            <p className="sl-imp__text">
              Showbook will scan your inbox for ticket emails and surface them here so you can pick
              which shows to import.
            </p>
            <div className="sl-imp__warning" data-testid="gmail-warning">
              <strong>{GMAIL_WARNING.title}</strong>
              <p>{GMAIL_WARNING.body}</p>
            </div>
            <ExternalSourceDisclaimer source={importSource} />
            <div className="sl-imp__actions sl-imp__actions--end">
              <Button variant="soft" onClick={closeModal}>
                Not now
              </Button>
              <Button
                variant="ink"
                onClick={() => startOauthPopup(gmailScanAccepted)}
                data-testid="gmail-consent-continue"
              >
                Continue with Gmail →
              </Button>
            </div>
            <p className="sl-imp__text sl-imp__alt">
              Rather not connect Gmail?{" "}
              <Link href="/add">Upload a PDF ticket or add a show by hand</Link>.
            </p>
          </div>
        )}

      {/* A finished Gmail scan that found nothing looks like a failure
          unless we say why and what to try. setlist.fm shows its form again. */}
      {!loading && !error && !dailyLimit && results.length === 0 && importSource === "gmail" && gmailAccessToken && (
        <div className="sl-imp__stack sl-imp__body" data-testid="bulk-import-no-results">
          <p className="sl-imp__text">
            The scan came up empty — it looks for ticket receipts (Ticketmaster, AXS, Dice,
            Eventbrite, venue box offices) in this inbox.
          </p>
          <p className="sl-imp__hint">
            If your tickets live in another Google account, run the scan again and pick that
            account. Or skip the inbox entirely — describe a show in one sentence on the Add page.
          </p>
          <div className="sl-imp__actions">
            <Button variant="soft" onClick={() => startOauthPopup(gmailScanAccepted)}>
              Try another account
            </Button>
            <Button variant="ink" href="/add">
              Describe a show instead
            </Button>
          </div>
        </div>
      )}

      {results.length > 0 && (
        <>
          <div className="sl-imp__list" role="group" aria-label="Tickets found">
            {results.map((ticket: BulkResult, i: number) => (
              <ImportTicketRow
                key={`${ticket.gmailMessageId}-${i}`}
                ticket={ticket}
                checked={selected.has(i)}
                onToggle={() => toggleSelected(i)}
                duplicate={isDuplicate({ ...ticket, date: ticket.date ?? typedDates[i] ?? null })}
                typedDate={typedDates[i]}
                onTypedDateChange={(date) => setTypedDate(i, date)}
              />
            ))}
          </div>
          <div className="sl-imp__actions sl-imp__actions--end">
            {addedCount > 0 && !adding && (
              <span className="sl-imp__added" role="status">
                {addedCount} added
              </span>
            )}
            <Button variant="soft" onClick={closeModal}>
              Cancel
            </Button>
            <Button variant="ink" onClick={addSelected} disabled={addableCount === 0 || adding}>
              {adding ? `Adding... ${addedCount}/${addableCount}` : `Add selected (${addableCount})`}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}

interface GmailConsentModalProps {
  submitting: boolean;
  error?: string | null;
  onAccept: () => void;
  onCancel: () => void;
}

/** One-time consent for the Gmail → Groq scan. */
export function GmailConsentModal({ submitting, error, onAccept, onCancel }: GmailConsentModalProps) {
  return (
    <Modal
      title="Before we scan your email"
      onClose={() => {
        if (!submitting) onCancel();
      }}
    >
      <p className="sl-imp__text sl-imp__body">
        Showbook will send the matched email subject + body (first 8&nbsp;KB) to{" "}
        <strong>Groq</strong>, a third-party AI provider, to extract ticket details. We don&apos;t
        store the raw email content — only the structured result. By accepting, you consent to this
        processing under our{" "}
        <a href="/privacy" target="_blank" rel="noreferrer">
          privacy policy
        </a>
        . You can change your mind anytime by disconnecting Gmail and not running another scan.
      </p>
      {error && (
        <p className="sl-imp__text" role="alert">
          {error}
        </p>
      )}
      <div className="sl-imp__actions sl-imp__actions--end">
        <Button variant="soft" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
        <Button variant="ink" onClick={onAccept} disabled={submitting}>
          {submitting ? "Saving…" : "Accept and scan"}
        </Button>
      </div>
    </Modal>
  );
}
