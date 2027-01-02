"use client";

import { useRef, type ChangeEventHandler, type ReactNode, type RefObject } from "react";
import { FileText, Link2, Mail, Pencil, ScanLine, ShieldCheck, Ticket, Wallet } from "lucide-react";
import { GMAIL_WARNING, IMPORT_LIST, linkProblem, passAllowance } from "@showbook/shared";
import type { GmailResult } from "@/app/(app)/add/types";
import { AddShowGmail, type GmailImportApi } from "@/components/add/AddShowGmail";
import { DailyLimitNotice } from "@/components/DailyLimitNotice";
import { Button, FieldInput } from "@/components/design-system";
import { fromImportList } from "@/lib/add-steps";
import { getDailyLimit, type DailyLimitInfo } from "@/lib/daily-limit";
import { trpc } from "@/lib/trpc";
import { ImportFrame, Note, PickRow, Refusal } from "./ImportParts";

const LIMIT_HINT = "You can still enter the details by hand.";

/**
 * "Import tickets", over the Add form, which stays as it was underneath.
 * A PDF, a Ticketmaster link and Gmail fill that form. The others have a page
 * of their own. Phone twin: `apps/mobile/components/import/ImportList.tsx`.
 */
export function ImportList({
  router,
  onClose,
  draft,
  link,
  pdf,
  gmail,
  gmailShowName,
  onPickGmail,
}: {
  router: { push: (href: string) => void };
  onClose: () => void;
  /** What is typed so far, as a ticket. */
  draft: ReactNode;
  link: {
    open: boolean;
    setOpen: (open: boolean) => void;
    value: string;
    setValue: (value: string) => void;
    submit: () => void;
    pending: boolean;
    error: unknown;
  };
  pdf: {
    input: RefObject<HTMLInputElement | null>;
    choose: ChangeEventHandler<HTMLInputElement>;
    pending: boolean;
    error: string | null;
    limit: DailyLimitInfo | null;
  };
  gmail: GmailImportApi;
  gmailShowName: string;
  onPickGmail: (result: GmailResult) => void;
}) {
  const forwarding = trpc.emailForwarding.status.useQuery();
  const allowance = passAllowance(trpc.pass.status.useQuery().data);
  const linkLimit = getDailyLimit(link.error);
  const linkRow = useRef<HTMLButtonElement>(null);
  const linkForm = useRef<HTMLFormElement>(null);
  const pdfRow = useRef<HTMLButtonElement>(null);
  return (
    <ImportFrame
      testId="import-list"
      title={IMPORT_LIST.title}
      intro={IMPORT_LIST.intro}
      back="Add a show"
      onBack={onClose}
      onClose={onClose}
      side={
        <>
          <div className="imp-draft">{draft}</div>
          {allowance && (
            <Note icon={<Ticket size={19} aria-hidden="true" />} tone="check" title={allowance.title}>{allowance.text}</Note>
          )}
          <div className="imp-draft">
            <Note icon={<ShieldCheck size={19} aria-hidden="true" />} title={IMPORT_LIST.draft}>{IMPORT_LIST.draftText}</Note>
          </div>
        </>
      }
    >
      <section aria-labelledby="import-from" className="imp-sources">
        <h2 id="import-from" className="imp-choices__title">{IMPORT_LIST.from}</h2>
        <div className="imp-rows">
          {forwarding.data?.configured !== false && (
            <PickRow {...IMPORT_LIST.email} tone="gold" icon={<Mail size={22} aria-hidden="true" />} onClick={() => router.push(fromImportList("/add/email"))} />
          )}
          <PickRow {...IMPORT_LIST.wallet} tone="green" icon={<Wallet size={22} aria-hidden="true" />} onClick={() => router.push(fromImportList("/add/wallet"))} />
          <PickRow {...IMPORT_LIST.flyer} tone="blue" icon={<ScanLine size={22} aria-hidden="true" />} onClick={() => router.push(fromImportList("/add/flyer"))} />
          <PickRow
            ref={pdfRow}
            title={IMPORT_LIST.pdf.title}
            detail={pdf.pending ? "Reading your ticket…" : IMPORT_LIST.pdf.detail}
            busy={pdf.pending}
            icon={<FileText size={22} aria-hidden="true" />}
            onClick={() => pdf.input.current?.click()}
          />
          <PickRow {...IMPORT_LIST.link} ref={linkRow} expanded={link.open} icon={<Link2 size={22} aria-hidden="true" />} onClick={() => link.setOpen(!link.open)} />
        </div>
        <input ref={pdf.input} type="file" accept=".pdf" onChange={pdf.choose} hidden data-testid="import-pdf" />
        {pdf.limit ? (
          <Refusal of={pdfRow}><DailyLimitNotice compact limit={pdf.limit} hint={LIMIT_HINT} /></Refusal>
        ) : pdf.error ? (
          <Refusal of={pdfRow}><p className="imp-error" role="alert">{pdf.error}</p></Refusal>
        ) : null}
        {link.open && (
          <form
            ref={linkForm}
            className="imp-link-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!link.pending) link.submit();
            }}
          >
            <FieldInput
              type="text"
              inputMode="url"
              autoComplete="off"
              aria-label={IMPORT_LIST.link.title}
              placeholder="https://www.ticketmaster.com/.../event/..."
              value={link.value}
              onChange={(e) => link.setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                link.setOpen(false);
                link.setValue("");
                linkRow.current?.focus();
              }}
              autoFocus
            />
            <Button type="submit" variant="ink" busy={link.pending} disabled={!link.value.trim()}>
              {link.pending ? "Loading…" : "Fill in"}
            </Button>
          </form>
        )}
        {link.open && linkLimit ? (
          <Refusal of={linkForm}><DailyLimitNotice compact limit={linkLimit} hint={LIMIT_HINT} /></Refusal>
        ) : link.open && link.error ? (
          <Refusal of={linkForm}><p className="imp-error" role="alert">{linkProblem(link.error)}</p></Refusal>
        ) : null}
      </section>
      <hr className="imp-rule" />
      <div className="imp-actions">
        <Button variant="soft" icon={<Pencil size={18} aria-hidden="true" />} onClick={onClose} data-testid="import-by-hand">
          {IMPORT_LIST.byHand}
        </Button>
      </div>
      <div className="imp-gmail">
        <button type="button" className="imp-link" aria-busy={gmail.scanning || undefined} onClick={gmail.start}>
          <Mail size={18} aria-hidden="true" />
          {gmail.scanning ? "Searching Gmail…" : "Search Gmail instead"}
        </button>
        <p className="imp-small">{GMAIL_WARNING.short}</p>
        <AddShowGmail
          gmail={gmail}
          showName={gmailShowName}
          onSelect={onPickGmail}
        />
      </div>
    </ImportFrame>
  );
}
