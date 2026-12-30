"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { AI_CONSENT, isDemoUserId } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { GmailConsentModal } from "@/components/shows-list/BulkImportModal";
import { AiConsentModal } from "./AiConsentModal";

// The demo account is shared and read-only, so a visitor's yes is kept here,
// until they reload, instead of on the account.
let demoAccepted = false;

export interface Consent {
  /** The saved answer, for the switch in Settings. */
  accepted: boolean;
  /**
   * Resolves true when the user has agreed, asking first if they haven't.
   * Call it right before sending; on false, send nothing.
   */
  ask: () => Promise<boolean>;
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
  const meta = { errorToast: false } as const;
  const { mutateAsync: acceptAi } = trpc.preferences.setAiConsent.useMutation({ meta });
  const { mutateAsync: acceptGmail } = trpc.preferences.acceptGmailScan.useMutation({ meta });

  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const resolveRef = useRef<((ok: boolean) => void) | null>(null);

  const settle = useCallback((ok: boolean) => {
    setOpen(false);
    resolveRef.current?.(ok);
    resolveRef.current = null;
  }, []);
  // Leaving the page with the question open is a no.
  useEffect(() => () => resolveRef.current?.(false), []);

  const ask = useCallback(async () => {
    if (isDemo && demoAccepted) return true;
    // Read it fresh: it may have been turned off in another tab or the app.
    const latest = await utils.preferences.get
      .fetch(undefined, { staleTime: 0 })
      .catch(() => utils.preferences.get.getData());
    const answer =
      kind === "ai" ? latest?.preferences?.acceptedAiAt : latest?.preferences?.acceptedGmailScanAt;
    if (answer != null) return true;
    resolveRef.current?.(false);
    setError(null);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      resolveRef.current = resolve;
    });
  }, [isDemo, kind, utils]);

  const accept = async () => {
    if (isDemo) {
      demoAccepted = true;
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
    accepted: (kind === "ai" ? saved?.acceptedAiAt : saved?.acceptedGmailScanAt) != null,
    ask,
    modal: !open ? null : kind === "ai" ? (
      <AiConsentModal {...props} />
    ) : (
      <GmailConsentModal {...props} />
    ),
  };
}
