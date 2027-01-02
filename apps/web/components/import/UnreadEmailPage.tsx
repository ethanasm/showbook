"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Clock3, Copy, Pencil, RefreshCw, ShieldCheck, Ticket, X } from "lucide-react";
import { IMPORT_WORDS, PASS_EMAILS, passEmailsLine, receivedAtLine, UNREAD_WORDS, unreadDone } from "@showbook/shared";
import { Button, CenteredMessage } from "@/components/design-system";
import { backToEmails, backToForm } from "@/lib/add-steps";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { Note, Source } from "./ImportParts";
import "./import.css";

/** The mail server may send it again at any moment. */
const POLL_MS = 20_000;

/**
 * An email that arrived while the reader was down. Showbook doesn't keep the
 * email itself, so it has to come again; this page moves on to its review when
 * it does. Phone twin: `apps/mobile/app/integrations/unread/[id].tsx`.
 */
export function UnreadEmailPage({ id }: { id: string }) {
  const router = useRouter();
  const utils = trpc.useUtils();
  const refreshCounts = useInvalidateSidebarCounts();
  const [said, setSaid] = useState("");
  const query = trpc.emailForwarding.unread.useQuery(
    { id },
    { retry: false, refetchInterval: (now) => (now.state.data?.state === "waiting" ? POLL_MS : false) },
  );
  const plan = trpc.pass.status.useQuery();
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      void Promise.all([utils.emailForwarding.invalidate(), refreshCounts()]);
      backToEmails(router, true);
    },
    onError: () => setSaid("That didn’t work. Try again."),
  });
  const state = query.data?.state;
  useEffect(() => {
    if (state === "ticket") router.replace(`/add/import/${id}${window.location.search}`);
    if (state === "news") router.replace(`/add/news/${id}${window.location.search}`);
  }, [state, id, router]);

  if (query.isPending || state === "ticket" || state === "news") return <CenteredMessage>Opening your email…</CenteredMessage>;
  if (!query.data || state !== "waiting") {
    const broken = query.error !== null && query.error.data?.code !== "NOT_FOUND";
    const words = broken
      ? { title: "We couldn’t open this email", intro: "It is still waiting, and your shows are unchanged." }
      : unreadDone(state);
    return (
      <div className="imp-page">
        <div className="imp-head">
          <h1>{words.title}</h1>
          <p>{words.intro}</p>
        </div>
        <div className="imp-actions">
          <Button variant="soft" onClick={() => backToEmails(router)}>Ticket emails</Button>
          {broken ? <Button variant="accent" onClick={() => void query.refetch()}>Try again</Button> : <Button variant="accent" onClick={() => backToForm(router, 3)}>{UNREAD_WORDS.byHand}</Button>}
        </div>
      </div>
    );
  }

  const { address, receivedAt } = query.data;
  const pass = plan.data?.pass ? plan.data : null;
  const check = async () => {
    setSaid("");
    const { data, error } = await query.refetch();
    if (error) setSaid("We couldn’t check. Try again.");
    else if (data?.state === "waiting") setSaid(UNREAD_WORDS.still);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address!);
      setSaid("Address copied.");
    } catch {
      setSaid("Could not copy. Select the address and copy it by hand.");
    }
  };

  return (
    <div className="imp-page" data-testid="unread-email">
      <div className="imp-bar">
        <button type="button" className="imp-link imp-link--muted" onClick={() => backToEmails(router)}>
          <ArrowLeft size={18} aria-hidden="true" />
          Back
        </button>
        <Button variant="soft" size="sm" onClick={() => backToForm(router, 3)} aria-label="Close" icon={<X aria-hidden="true" />} />
      </div>
      <header className="imp-head">
        <h1>{UNREAD_WORDS.title}</h1>
        <p>{UNREAD_WORDS.intro}</p>
      </header>
      <div className="imp-cols">
        <div className="imp-side">
          <Source icon={<Clock3 size={21} aria-hidden="true" />} title={IMPORT_WORDS.source}>{receivedAtLine(receivedAt)}</Source>
          {pass && (
            <Note icon={<Ticket size={19} aria-hidden="true" />} tone="check" title="Your free show pass">
              {passEmailsLine(pass.passEmails, PASS_EMAILS)}
            </Note>
          )}
        </div>
        <div className="imp-box">
          <div className="imp-news">
            <h2>{UNREAD_WORDS.again}</h2>
            <p>{UNREAD_WORDS.againText}</p>
          </div>
          {address && (
            <div className="imp-address">
              <strong>{address}</strong>
              <button type="button" className="imp-link" onClick={() => void copy()}>
                <Copy size={18} aria-hidden="true" />
                {UNREAD_WORDS.copy}
              </button>
            </div>
          )}
          <Note icon={<ShieldCheck size={19} aria-hidden="true" />} tone="ok" title={UNREAD_WORDS.unchanged}>{UNREAD_WORDS.unchangedText}</Note>
          <div className="imp-actions">
            <Button variant="soft" disabled={dismiss.isPending} onClick={() => dismiss.mutate({ ids: [id] })}>{UNREAD_WORDS.drop}</Button>
            <Button variant="accent" disabled={query.isFetching || dismiss.isPending} onClick={() => void check()}>
              {UNREAD_WORDS.check}
              <RefreshCw aria-hidden="true" />
            </Button>
          </div>
          <p className="imp-said" role="status">{said}</p>
          <Link className="imp-link" href="/add">
            <Pencil size={18} aria-hidden="true" />
            {UNREAD_WORDS.byHand}
          </Link>
        </div>
      </div>
    </div>
  );
}
