"use client";

import { useCallback, useState } from "react";
import { trpc } from "@/lib/trpc";
import "./add.css";
import type { GmailResult } from "@/app/(app)/add/types";
import { getDailyLimit, type DailyLimitInfo } from "@/lib/daily-limit";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";

type ScanGmailMutation = ReturnType<typeof trpc.enrichment.scanGmailForShow.useMutation>;

export interface GmailImportApi {
  scanning: boolean;
  results: GmailResult[];
  showResults: boolean;
  /** Set when the scan was refused by a daily limit. */
  dailyLimit?: DailyLimitInfo | null;
  start: () => void;
  hide: () => void;
}

/**
 * Drives the per-show Gmail scan that powers the headliner-card
 * "Gmail receipts" import on the Add page: opens the OAuth popup,
 * waits for the postMessage with an access token, then calls
 * `enrichment.scanGmailForShow` to find ticket emails matching the
 * already-entered headliner. The dropdown surfaces matches that the
 * user can click to autofill the form.
 *
 * With no headliner there is nothing to match against, so it calls
 * `openInboxImport` instead: the importer on the Shows page, which scans
 * the whole inbox.
 */
export function useAddShowGmail(args: {
  scanGmailForShow: ScanGmailMutation;
  getHeadlinerName: () => string;
  getVenueName: () => string;
  openInboxImport: () => void;
}): GmailImportApi {
  const { scanGmailForShow, getHeadlinerName, getVenueName, openInboxImport } = args;
  const [scanning, setScanning] = useState(false);
  const [results, setResults] = useState<GmailResult[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [dailyLimit, setDailyLimit] = useState<DailyLimitInfo | null>(null);

  const start = useCallback(() => {
    const headlinerName = getHeadlinerName().trim();
    if (headlinerName.length < 2) {
      setShowResults(false);
      openInboxImport();
      return;
    }
    setScanning(true);
    setShowResults(true);
    setDailyLimit(null);
    setResults([]);

    const popup = window.open("/api/gmail", "gmail-auth", "width=500,height=600,popup=yes");

    const handler = async (e: MessageEvent) => {
      if (e.data?.type === "gmail-auth" && e.data.accessToken) {
        // The popup closes itself right after this message. Stop watching
        // it, or that reads as a cancel while the scan is still running.
        clearInterval(checkClosed);
        window.removeEventListener("message", handler);
        try {
          const venueName = getVenueName();
          const next = await scanGmailForShow.mutateAsync({
            accessToken: e.data.accessToken,
            headliner: headlinerName,
            venue: venueName || undefined,
          });
          setResults(next);
        } catch (err) {
          setResults([]);
          setDailyLimit(getDailyLimit(err));
        } finally {
          setScanning(false);
        }
      }
      if (e.data?.type === "gmail-auth-error") {
        clearInterval(checkClosed);
        window.removeEventListener("message", handler);
        setScanning(false);
        setShowResults(false);
      }
    };
    window.addEventListener("message", handler);

    const checkClosed = setInterval(() => {
      if (popup?.closed) {
        clearInterval(checkClosed);
        window.removeEventListener("message", handler);
        setScanning(false);
        setShowResults(false);
      }
    }, 500);
  }, [scanGmailForShow, getHeadlinerName, getVenueName, openInboxImport]);

  const hide = useCallback(() => setShowResults(false), []);

  return { scanning, results, showResults, dailyLimit, start, hide };
}

interface AddShowGmailProps {
  gmail: GmailImportApi;
  headlinerName: string;
  onSelect: (result: GmailResult) => void;
}

export function AddShowGmail({ gmail, headlinerName, onSelect }: AddShowGmailProps) {
  if (!gmail.showResults) return null;
  return (
    <div className="add-gmail" data-testid="add-gmail-results">
      {gmail.scanning && (
        <div className="add-gmail__status" role="status">
          Scanning Gmail for &ldquo;{headlinerName}&rdquo;...
        </div>
      )}
      {!gmail.scanning && gmail.dailyLimit && (
        <DailyLimitNotice
          compact
          limit={gmail.dailyLimit}
          hint="You can still fill in the fields below by hand."
        />
      )}
      {!gmail.scanning && !gmail.dailyLimit && gmail.results.length === 0 && (
        <div className="add-gmail__status">
          No ticket emails matched &ldquo;{headlinerName}&rdquo; in that inbox.
          If the receipt lives in another account, scan again and pick it —
          or just fill in the fields below.
        </div>
      )}
      {gmail.results.map((result, i) => (
        <button
          key={i}
          type="button"
          className="add-result"
          onClick={() => {
            onSelect(result);
            gmail.hide();
          }}
        >
          <span className="add-result__text">
            <span className="add-result__title">{result.headliner}</span>
            <span className="add-result__sub add-gmail__meta">
              {result.venue_name && <span>{result.venue_name}</span>}
              {result.date && <span>{result.date}</span>}
              {result.seat && <span>{result.seat}</span>}
              {result.price && <span>${result.price}</span>}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
