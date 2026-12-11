"use client";

import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/design-system/Button";
import { Field, FieldInput } from "@/components/design-system/Field";
import { SettingsCard } from "@/components/PreferencesPrimitives";
import "@/components/preferences/settings.css";

function formatRelative(d: Date | null | string): string {
  if (!d) return "never";
  const date = typeof d === "string" ? new Date(d) : d;
  const ms = Date.now() - date.getTime();
  if (ms < 60_000) return "just now";
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min${mins === 1 ? "" : "s"} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

interface ScrapeConfigSectionProps {
  venueId: string;
  venueName: string;
}

/**
 * Venue scrape config, for venues that aren't on Ticketmaster: the URL of
 * the venue's upcoming-events page and how often to fetch it.
 */
export function ScrapeConfigSection({
  venueId,
  venueName,
}: ScrapeConfigSectionProps) {
  const utils = trpc.useUtils();
  const statusQuery = trpc.venues.scrapeStatus.useQuery(
    { venueId },
    { enabled: Boolean(venueId) },
  );

  const [url, setUrl] = useState("");
  const [frequency, setFrequency] = useState<number>(7);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (statusQuery.data?.config) {
      setUrl(statusQuery.data.config.url);
      setFrequency(statusQuery.data.config.frequencyDays);
    }
  }, [statusQuery.data]);

  const saveMutation = trpc.venues.saveScrapeConfig.useMutation({
    onSuccess: () => {
      utils.venues.scrapeStatus.invalidate({ venueId });
      setEditing(false);
    },
  });

  const config = statusQuery.data?.config;
  const lastRun = statusQuery.data?.lastRun;
  const hasConfig = !!config;
  const showForm = editing || !hasConfig;

  return (
    <SettingsCard
      title="Scrape config"
      sub="for venues that aren't on Ticketmaster"
    >
      {!showForm && config ? (
        <>
          <SettingRowStatic label="URL">
            <a
              href={config.url}
              target="_blank"
              rel="noreferrer"
              className="set-row__value set-row__value--link"
            >
              {config.url}
            </a>
          </SettingRowStatic>
          <SettingRowStatic label="Frequency">
            <span className="set-row__value">
              every {config.frequencyDays} day
              {config.frequencyDays === 1 ? "" : "s"}
            </span>
          </SettingRowStatic>
          <p className="set-note">
            {lastRun ? (
              <>
                Last scrape:{" "}
                {formatRelative(lastRun.completedAt ?? lastRun.startedAt)}{" "}
                {lastRun.status === "success"
                  ? `— ${lastRun.eventsCreated} new events (${lastRun.eventsFound} found)`
                  : lastRun.status === "error"
                    ? `— failed: ${lastRun.errorMessage ?? "unknown error"}`
                    : "— still running"}
              </>
            ) : (
              <>No scrape has run yet — the next weekly run will pick this up.</>
            )}
          </p>
          <div className="set-actions">
            <Button variant="soft" size="sm" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                if (
                  confirm(
                    `Stop scraping ${venueName}? You can re-add the URL anytime.`,
                  )
                ) {
                  saveMutation.mutate({ venueId, config: null });
                }
              }}
              disabled={saveMutation.isPending}
            >
              Remove
            </Button>
          </div>
        </>
      ) : (
        <form
          className="set-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!url.trim()) return;
            saveMutation.mutate({
              venueId,
              config: { url: url.trim(), frequencyDays: frequency },
            });
          }}
        >
          <p className="set-note">
            Paste the URL of {venueName}&apos;s upcoming-events page.
            We&apos;ll fetch the page weekly and use AI to extract upcoming
            shows.
          </p>
          <div className="set-form-row">
            <div className="set-fld--grow">
              <Field label="Events page URL">
                <FieldInput
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com/upcoming"
                  required
                />
              </Field>
            </div>
            <Field label="Check every">
              <SelectInput
                value={frequency}
                onChange={(e) => setFrequency(Number(e.target.value))}
              >
                <option value={1}>day</option>
                <option value={7}>week</option>
                <option value={14}>2 weeks</option>
                <option value={30}>month</option>
              </SelectInput>
            </Field>
          </div>
          <div className="set-actions">
            <Button
              type="submit"
              variant="ink"
              size="sm"
              disabled={saveMutation.isPending || !url.trim()}
            >
              {saveMutation.isPending ? "Saving…" : "Save"}
            </Button>
            {hasConfig && (
              <Button variant="soft" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
          {saveMutation.error && (
            <p className="set-error">{saveMutation.error.message}</p>
          )}
        </form>
      )}
    </SettingsCard>
  );
}

function SettingRowStatic({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="set-row set-row--kv">
      <span className="set-row__label">{label}</span>
      <div className="set-row__control">
        {children}
      </div>
    </div>
  );
}

function SelectInput(
  props: React.SelectHTMLAttributes<HTMLSelectElement>,
) {
  return <select className="dbk-in" {...props} />;
}
