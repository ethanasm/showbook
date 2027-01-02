"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Clock3, Copy, Inbox, Lock, Mail, Ticket } from "lucide-react";
import { FORWARD_WORDS as WORDS, isDemoReadOnly, newsLabel, passAllowance, receivedAtLine, reviewDay, UNREAD_WORDS } from "@showbook/shared";
import { Button, CenteredMessage } from "@/components/design-system";
import { backToForm, backToImports, fromImportList } from "@/lib/add-steps";
import { trpc } from "@/lib/trpc";
import { ImportFrame, Note, PickRow, Source } from "./ImportParts";

/** A forwarded ticket takes a few seconds to land. */
const POLL_MS = 20_000;

/**
 * Ticket emails, from the import list: the permission first, then the private
 * address and what waits for review. Turning it off or replacing the address
 * stays in Settings. Phone twin: `apps/mobile/app/integrations/email.tsx`.
 */
export function ForwardEmailPage() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [said, setSaid] = useState("");
  const status = trpc.emailForwarding.status.useQuery();
  const address = status.data?.address ?? null;
  const pending = trpc.emailForwarding.pending.useQuery(undefined, {
    enabled: status.data !== undefined,
    refetchInterval: address ? POLL_MS : false,
  });
  const allowance = passAllowance(trpc.pass.status.useQuery().data);
  const enable = trpc.emailForwarding.enable.useMutation({
    meta: { errorToast: false },
    onSuccess: () => utils.emailForwarding.invalidate(),
  });

  if (status.isPending) return <CenteredMessage>Opening your ticket emails…</CenteredMessage>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address!);
      setSaid("Address copied.");
    } catch {
      setSaid("Could not copy. Select the address and copy it by hand.");
    }
  };
  const byHand = () => backToForm(router);
  const open = (path: string) => router.push(fromImportList(path));
  const { tickets = [], updates = [], unread = [] } = pending.data ?? {};
  const waiting = tickets.length + updates.length + unread.length;
  const list = waiting > 0 && (
    <section aria-labelledby="waiting">
      <h2 id="waiting" className="imp-choices__title">{WORDS.waiting}</h2>
      <div className="imp-rows">
        {tickets.map((ticket) => (
          <PickRow
            key={ticket.id}
            icon={<Ticket size={22} aria-hidden="true" />}
            title={ticket.production_name ?? ticket.headliner}
            detail={[ticket.date ? reviewDay(ticket.date) : "Date missing", ticket.venue_name].filter(Boolean).join(" · ")}
            onClick={() => open(`/add/import/${ticket.id}`)}
          />
        ))}
        {updates.map((item) => (
          <PickRow
            key={item.id}
            icon={<Inbox size={22} aria-hidden="true" />}
            title={item.production_name ?? item.headliner}
            detail={[newsLabel(item), item.venue_name].filter(Boolean).join(" · ")}
            onClick={() => open(`/add/news/${item.id}`)}
          />
        ))}
        {unread.map((item) => (
          <PickRow
            key={item.id}
            icon={<Clock3 size={22} aria-hidden="true" />}
            title={UNREAD_WORDS.label}
            detail={receivedAtLine(item.receivedAt)}
            onClick={() => open(`/add/email/${item.id}`)}
          />
        ))}
      </div>
    </section>
  );

  return (
    <ImportFrame
      testId="forward-email"
      title={address ? WORDS.onTitle : WORDS.title}
      intro={address ? WORDS.onIntro : WORDS.intro}
      back="Back"
      onBack={() => backToImports(router)}
      onClose={byHand}
      side={
        <>
          <Source icon={<Mail size={21} aria-hidden="true" />} title={WORDS.source}>{WORDS.sourceText}</Source>
          {allowance && (
            <Note icon={<Ticket size={19} aria-hidden="true" />} tone="check" title={allowance.title}>{allowance.text}</Note>
          )}
        </>
      }
    >
      {address ? (
        <>
          <div className="imp-address">
            <div>
              <span className="imp-small">{WORDS.address}</span>
              <strong data-testid="forwarding-address">{address}</strong>
            </div>
            <button type="button" className="imp-link" onClick={() => void copy()}>
              <Copy size={18} aria-hidden="true" />
              {WORDS.copy}
            </button>
          </div>
          <p className="imp-small">{WORDS.addressText}</p>
          <p className="imp-said" role="status">{said}</p>
          <hr className="imp-rule" />
          {list || <p className="imp-small">{pending.isSuccess ? WORDS.nothing : pending.error ? WORDS.failed : "Checking for emails…"}</p>}
          <div className="imp-actions">
            <Button variant="soft" onClick={byHand}>{WORDS.byHand}</Button>
          </div>
        </>
      ) : status.data?.configured ? (
        <>
          {list}
          <div className="imp-news">
            <h2>{WORDS.ask}</h2>
            <p>
              {WORDS.askText}{" "}
              <a href="/privacy" target="_blank" rel="noreferrer">See the privacy policy</a>.
            </p>
          </div>
          <Note icon={<Lock size={19} aria-hidden="true" />} title={WORDS.separate}>{WORDS.separateText}</Note>
          {enable.error && !isDemoReadOnly(enable.error) && <p className="imp-error" role="alert">That didn’t work. Try again.</p>}
          <div className="imp-actions">
            <Button variant="soft" onClick={byHand}>{WORDS.byHand}</Button>
            <Button variant="accent" disabled={enable.isPending} onClick={() => enable.mutate()} data-testid="forwarding-enable">
              {enable.isPending ? "Turning on…" : WORDS.turnOn}
              {!enable.isPending && <ArrowRight size={18} aria-hidden="true" />}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="imp-news">
            <h2>{status.error ? "Ticket emails" : WORDS.off}</h2>
            <p>{status.error ? WORDS.failed : WORDS.offText}</p>
          </div>
          {list}
          <div className="imp-actions">
            <Button variant="soft" onClick={byHand}>{WORDS.byHand}</Button>
            {status.error && <Button variant="accent" onClick={() => void status.refetch()}>Try again</Button>}
          </div>
        </>
      )}
    </ImportFrame>
  );
}
