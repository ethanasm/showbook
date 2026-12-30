"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import "./add.css";
import type { GmailResult } from "@/app/(app)/add/types";
import { getDailyLimit, type DailyLimitInfo } from "@/lib/daily-limit";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";

type ScanGmailMutation = ReturnType<typeof trpc.enrichment.scanGmailForShow.useMutation>;

/** Why a press of the button didn't lead to a scan, or the scan failed. */
export type GmailProblem = "needs-name" | "blocked" | "failed";

const PROBLEM_TEXT: Record<GmailProblem, string> = {
  "needs-name":
    "Add the artist or title first, and we'll look for that ticket. To scan your whole inbox, use Import on the Shows page.",
  blocked: "Your browser blocked the Google window. Allow pop-ups for Showbook, then try again.",
  failed: "We couldn't scan Gmail. Try again, and allow read-only access if Google asks.",
};

export interface GmailImportApi {
  scanning: boolean;
  results: GmailResult[];
  showResults: boolean;
  /** Set when the scan was refused by a daily limit. */
  dailyLimit?: DailyLimitInfo | null;
  problem?: GmailProblem | null;
  start: () => void;
  hide: () => void;
}

/**
 * Drives the "Gmail receipts" import on the Add page: opens the OAuth
 * popup, waits for the postMessage with an access token, then calls
 * `enrichment.scanGmailForShow` to find ticket emails matching the
 * already-entered artist or title. The dropdown surfaces matches that the
 * user can click to autofill the form.
 *
 * With no name there is nothing to match against, so an empty form goes
 * to the importer on the Shows page (`openInboxImport`), which scans the
 * whole inbox. That leaves this page, so a form with anything else in it
 * asks for the name instead of losing what was entered.
 */
export function useAddShowGmail(args: {
  /** Asks before the matching emails go to the AI service. */
  askConsent: () => Promise<boolean>;
  scanGmailForShow: ScanGmailMutation;
  /** The artist, or the title of a theatre show or festival. */
  getShowName: () => string;
  getVenueName: () => string;
  hasOtherEntries: () => boolean;
  openInboxImport: () => void;
}): GmailImportApi {
  const { askConsent, scanGmailForShow, getShowName, getVenueName, hasOtherEntries, openInboxImport } = args;
  const [scanning, setScanning] = useState(false);
  const [results, setResults] = useState<GmailResult[]>([]);
  const [showResults, setShowResults] = useState(false);
  const [dailyLimit, setDailyLimit] = useState<DailyLimitInfo | null>(null);

  const [problem, setProblem] = useState<GmailProblem | null>(null);
  const busyRef = useRef(false);
  const stopWaitingRef = useRef<() => void>(() => {});
  useEffect(() => () => stopWaitingRef.current(), []);

  const start = useCallback(() => {
    // A second press would run, and charge for, a second scan.
    if (busyRef.current) return;
    setResults([]);
    setDailyLimit(null);
    setProblem(null);

    const showName = getShowName().trim();
    if (showName.length < 2) {
      if (hasOtherEntries()) {
        setProblem("needs-name");
        setShowResults(true);
      } else {
        setShowResults(false);
        openInboxImport();
      }
      return;
    }

    setShowResults(true);
    const popup = window.open("/api/gmail", "gmail-auth", "width=500,height=600,popup=yes");
    if (!popup) {
      setProblem("blocked");
      return;
    }
    busyRef.current = true;
    setScanning(true);

    const finish = () => {
      busyRef.current = false;
      setScanning(false);
    };
    const handler = async (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === "gmail-auth" && e.data.accessToken) {
        // The popup closes itself right after this message. Stop watching
        // it, or that reads as a cancel while the scan is still running.
        stopWaiting();
        try {
          if (!(await askConsent())) {
            setShowResults(false);
            return;
          }
          const venueName = getVenueName();
          const next = await scanGmailForShow.mutateAsync({
            accessToken: e.data.accessToken,
            headliner: showName,
            venue: venueName || undefined,
          });
          setResults(next);
        } catch (err) {
          const limit = getDailyLimit(err);
          setDailyLimit(limit);
          if (!limit) setProblem("failed");
        } finally {
          finish();
        }
      } else if (e.data?.type === "gmail-auth-error") {
        // Sent when Google's answer was no use. Cancelling there only
        // closes the window.
        stopWaiting();
        setProblem("failed");
        finish();
      }
    };
    const checkClosed = setInterval(() => {
      if (popup.closed) {
        stopWaiting();
        setShowResults(false);
        finish();
      }
    }, 500);
    const stopWaiting = () => {
      clearInterval(checkClosed);
      window.removeEventListener("message", handler);
    };
    stopWaitingRef.current = stopWaiting;
    window.addEventListener("message", handler);
  }, [askConsent, scanGmailForShow, getShowName, getVenueName, hasOtherEntries, openInboxImport]);

  const hide = useCallback(() => setShowResults(false), []);

  return { scanning, results, showResults, dailyLimit, problem, start, hide };
}

interface AddShowGmailProps {
  gmail: GmailImportApi;
  showName: string;
  onSelect: (result: GmailResult) => void;
}

export function AddShowGmail({ gmail, showName, onSelect }: AddShowGmailProps) {
  if (!gmail.showResults) return null;
  return (
    <div className="add-gmail" data-testid="add-gmail-results">
      {gmail.scanning && (
        <div className="add-gmail__status" role="status">
          Scanning Gmail for &ldquo;{showName}&rdquo;...
        </div>
      )}
      {!gmail.scanning && gmail.dailyLimit && (
        <DailyLimitNotice
          compact
          limit={gmail.dailyLimit}
          hint="You can still fill in the fields below by hand."
        />
      )}
      {!gmail.scanning && gmail.problem && (
        <div className="add-gmail__status" role="alert">{PROBLEM_TEXT[gmail.problem]}</div>
      )}
      {!gmail.scanning && !gmail.dailyLimit && !gmail.problem && gmail.results.length === 0 && (
        <div className="add-gmail__status">
          No ticket emails matched &ldquo;{showName}&rdquo; in that inbox.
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
