"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { AI_CONSENT, isDemoUserId } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { GmailConsentModal } from "@/components/shows-list/BulkImportModal";
import { AiConsentModal } from "./AiConsentModal";

// The demo account is shared and read-only, so a visitor's yes is kept here,
// until they reload, instead of on the account.
let demoAccepted = false;
const demoListeners = new Set<() => void>();
function setDemoAccepted(next: boolean) {
  demoAccepted = next;
  demoListeners.forEach((notify) => notify());
}
function subscribeDemo(notify: () => void) {
  demoListeners.add(notify);
  return () => demoListeners.delete(notify);
}

export interface Consent {
  /** The saved answer, for the switch in Settings. */
  accepted: boolean;
  /**
   * Resolves true when the user has agreed, asking first if they haven't.
   * Call it right before sending; on false, send nothing. A second call while
   * the first is still going is a no.
   */
  ask: () => Promise<boolean>;
  /** Takes back the yes to AI. */
  turnOff: () => void;
  turningOff: boolean;
  /** Render this once wherever the hook is used. */
  modal: ReactNode;
}

/**
 * Asks before the user's data goes to the AI service: `ai` for what they
 * type and upload, `gmail` for a scan of their inbox. The server refuses a
 * call without the matching answer (packages/api/src/ai-consent.ts).
 */
export function useConsent(kind: "ai" | "gmail"): Consent {
  const utils = trpc.useUtils();
  const { data: session } = useSession();
  const isDemo = isDemoUserId(session?.user?.id);
  const prefs = trpc.preferences.get.useQuery(undefined, { staleTime: 60_000 });
  const demoYes = useSyncExternalStore(subscribeDemo, () => demoAccepted, () => false);
  // "always": offline has to fail and say so, not wait for a connection.
  const options = { networkMode: "always", meta: { errorToast: false } } as const;
  const { mutateAsync: acceptAi } = trpc.preferences.setAiConsent.useMutation(options);
  const { mutateAsync: acceptGmail } = trpc.preferences.acceptGmailScan.useMutation(options);
  const off = trpc.preferences.setAiConsent.useMutation({
    networkMode: "always",
    onSuccess: () => utils.preferences.get.invalidate(),
  });

  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const askingRef = useRef(false);
  // Goes up when an ask ends, so an answer that loads after that is ignored.
  const runRef = useRef(0);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const end = useCallback((ok: boolean) => {
    runRef.current += 1;
    askingRef.current = false;
    resolveRef.current?.(ok);
    resolveRef.current = null;
  }, []);
  const settle = useCallback(
    (ok: boolean) => {
      setOpen(false);
      end(ok);
    },
    [end],
  );
  // Leaving the page with the question open is a no.
  useEffect(() => () => end(false), [end]);

  const ask = useCallback(async () => {
    if (isDemo && demoAccepted) return true;
    if (askingRef.current) return false;
    askingRef.current = true;
    const run = runRef.current;
    // Read it fresh: it may have been turned off in another tab or the app.
    // Through the plain client, because a React Query fetch waits for a
    // connection.
    const latest = await utils.client.preferences.get
      .query()
      .then((data) => {
        utils.preferences.get.setData(undefined, data);
        return data;
      })
      .catch(() => utils.preferences.get.getData());
    if (run !== runRef.current) return false;
    const answer =
      kind === "ai" ? latest?.preferences?.acceptedAiAt : latest?.preferences?.acceptedGmailScanAt;
    if (answer != null) {
      end(true);
      return true;
    }
    setError(null);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  }, [end, isDemo, kind, utils]);

  const accept = async () => {
    if (isDemo) {
      setDemoAccepted(true);
      settle(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      if (kind === "ai") await acceptAi({ accepted: true });
      else await acceptGmail();
      void utils.preferences.get.invalidate();
      settle(true);
    } catch {
      setError(AI_CONSENT.saveFailed);
    } finally {
      setSubmitting(false);
    }
  };

  const props = {
    submitting,
    error,
    onAccept: () => void accept(),
    onCancel: () => settle(false),
  };
  const saved = prefs.data?.preferences;
  return {
    accepted: isDemo
      ? demoYes
      : (kind === "ai" ? saved?.acceptedAiAt : saved?.acceptedGmailScanAt) != null,
    ask,
    turnOff: () => {
      if (isDemo) setDemoAccepted(false);
      else off.mutate({ accepted: false });
    },
    turningOff: off.isPending,
    modal: !open ? null : kind === "ai" ? (
      <AiConsentModal {...props} />
    ) : (
      <GmailConsentModal {...props} />
    ),
  };
}
