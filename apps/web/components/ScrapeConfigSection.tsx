"use client";

import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { Card } from "@/components/design-system/Card";
import { Field, FieldInput } from "@/components/design-system/Field";
import { Modal } from "@/components/design-system/Modal";
import "@/components/catalog/catalog.css";

export function formatRelative(d: Date | null | string, now = Date.now()): string {
  if (!d) return "never";
  const date = typeof d === "string" ? new Date(d) : d;
  const ms = now - date.getTime();
  if (ms < 60_000) return "just now";
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

const FREQUENCIES: Array<[days: number, label: string]> = [
  [1, "Day"],
  [7, "Week"],
  [14, "2 weeks"],
  [30, "Month"],
];

function frequencyText(days: number): string {
  return `every ${days} day${days === 1 ? "" : "s"}`;
}

interface ScrapeConfigSectionProps {
  venueId: string;
  venueName: string;
}

/**
 * Venue detail side card for venues Ticketmaster does not cover: the
 * calendar page to scrape, how often, and the last run.
 *
 * Only an admin can set, change or remove the calendar page
 * (`venues.saveScrapeConfig` is admin only: the server fetches that URL on a
 * schedule and runs the page through the LLM). Everyone else sees the saved
 * config and the last run read-only, and nothing at all when no page is set.
 */
export function ScrapeConfigSection({ venueId, venueName }: ScrapeConfigSectionProps) {
  const utils = trpc.useUtils();
  const isAdmin =
    trpc.admin.amIAdmin.useQuery(undefined, { staleTime: 5 * 60_000 }).data?.isAdmin ??
    false;
  // Saving a page also checks it. Poll until that run shows up and finishes.
  const [checking, setChecking] = useState<{ afterRunId: string | null } | null>(null);
  const statusQuery = trpc.venues.scrapeStatus.useQuery(
    { venueId },
    { enabled: Boolean(venueId), refetchInterval: checking ? 3_000 : false },
  );

  const [notQueued, setNotQueued] = useState(false);

  const [url, setUrl] = useState("");
  const [frequency, setFrequency] = useState<number>(7);
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  useEffect(() => {
    // Not while someone is typing: a check that finishes would undo it.
    if (statusQuery.data?.config && !editing) {
      setUrl(statusQuery.data.config.url);
      setFrequency(statusQuery.data.config.frequencyDays);
    }
  }, [statusQuery.data, editing]);

  const latest = statusQuery.data?.lastRun;
  const checkDone =
    checking && latest && latest.id !== checking.afterRunId &&
    latest.status !== "running" &&
    // Two quick saves: the first address's check isn't this one's answer.
    new Date(latest.startedAt) >= new Date(statusQuery.data?.config?.savedAt ?? 0);
  useEffect(() => {
    if (!checking) return;
    if (checkDone) {
      setChecking(null);
      void utils.venues.upcomingAnnouncements.invalidate({ venueId });
      void utils.venues.detail.invalidate({ venueId });
      return;
    }
    const timer = setTimeout(() => setChecking(null), 15 * 60_000);
    return () => clearTimeout(timer);
  }, [checking, checkDone, utils, venueId]);

  // Cancel puts the saved values back and clears the last save error.
  function cancelEdit() {
    const saved = statusQuery.data?.config;
    if (saved) {
      setUrl(saved.url);
      setFrequency(saved.frequencyDays);
    }
    saveMutation.reset();
    setEditing(false);
  }

  const saveMutation = trpc.venues.saveScrapeConfig.useMutation({
    onSuccess: (data, input) => {
      setNotQueued(Boolean(input.config) && !data.checkQueued);
      setChecking(data.checkQueued ? { afterRunId: latest?.id ?? null } : null);
      utils.venues.scrapeStatus.invalidate({ venueId });
      setEditing(false);
      setConfirmRemove(false);
    },
  });

  const config = statusQuery.data?.config;
  const lastRun = statusQuery.data?.lastRun;
  const hasConfig = !!config;
  const showForm = isAdmin && (editing || !hasConfig);

  const lastRunText = checking
    ? "Checking the page now…"
    : notQueued
    ? "Saved, but the check couldn't start. The next nightly run will pick this up."
    : lastRun
    ? `Last scrape ${formatRelative(lastRun.completedAt ?? lastRun.startedAt)}: ${
        lastRun.status === "success"
          ? lastRun.eventsFound === 0
            ? "no upcoming shows found on this page. If you can see shows there, try another page on the site that lists them."
            : `${lastRun.eventsCreated} new events, ${lastRun.eventsFound} found`
          : lastRun.status === "error"
            ? `couldn't read the page. ${lastRun.errorMessage ?? "Unknown error."}`
            : "still running"
      }`
    : "No scrape has run yet. The next nightly run will pick this up.";

  // Nothing to read and nothing this user may set.
  if (!isAdmin && !hasConfig) return null;

  return (
    <Card className="cat-card" data-testid="scrape-config">
      <h2 className="cat-card__title">Scrape config</h2>
      <p className="cat-card__text">
        For shows Ticketmaster doesn&apos;t list, taken from the venue&apos;s own
        calendar page.
      </p>
      {!showForm && config ? (
        <>
          <div className="cat-card__row-text">
            <span className="cat-card__row-label">Calendar page</span>
            <a href={config.url} target="_blank" rel="noreferrer">
              {config.url}
            </a>
          </div>
          <div className="cat-card__row-text">
            <span className="cat-card__row-label">Check</span>
            {frequencyText(config.frequencyDays)}
          </div>
          <p className="cat-card__text">{lastRunText}</p>
          {isAdmin && (
            <div className="cat-card__actions">
              <Button variant="soft" size="sm" onClick={() => setEditing(true)}>
                Edit
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={saveMutation.isPending}
                onClick={() => setConfirmRemove(true)}
              >
                Remove
              </Button>
            </div>
          )}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!url.trim()) return;
            saveMutation.mutate({
              venueId,
              config: { url: url.trim(), frequencyDays: frequency },
            });
          }}
          className="cat-card"
        >
          <Field
            label="Calendar page"
            hint={`The URL of ${venueName}'s upcoming-events page. We check it when you save and then on a schedule, and use AI to pull out upcoming shows. Sites that block automated readers or need JavaScript to show their dates can't be read.`}
            error={saveMutation.error?.message}
          >
            <FieldInput
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/upcoming"
              required
            />
          </Field>
          <div className="dbk-fld">
            <span id={`scrape-freq-${venueId}`}>Check every</span>
            <div
              className="cat-seg"
              role="group"
              aria-labelledby={`scrape-freq-${venueId}`}
            >
              {FREQUENCIES.map(([days, label]) => (
                <button
                  key={days}
                  type="button"
                  aria-pressed={frequency === days}
                  onClick={() => setFrequency(days)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {hasConfig && <p className="cat-card__text">{lastRunText}</p>}
          <div className="cat-card__actions">
            <Button
              type="submit"
              size="sm"
              disabled={saveMutation.isPending || !url.trim()}
            >
              {saveMutation.isPending ? "Saving…" : "Save"}
            </Button>
            {hasConfig && (
              <Button variant="soft" size="sm" onClick={cancelEdit}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
      {isAdmin && confirmRemove && (
        <Modal title={`Stop scraping ${venueName}?`} onClose={() => setConfirmRemove(false)}>
          <p className="cat-card__text">You can add the calendar page again anytime.</p>
          <div className="cat-card__actions">
            <Button
              variant="danger"
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate({ venueId, config: null })}
            >
              Stop scraping
            </Button>
            <Button variant="soft" onClick={() => setConfirmRemove(false)}>
              Cancel
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}
