"use client";

import { Fragment, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Copy, Ticket } from "lucide-react";
import { EMAIL_IMPORT_BATCH_SIZE, chunk, localIsoDate, newsLabel, receivedAtLine, UNREAD_WORDS } from "@showbook/shared";
import { trpc } from "@/lib/trpc";
import { useInvalidateSidebarCounts } from "@/lib/sidebar-counts";
import { Button } from "@/components/design-system";
import { SettingRow } from "@/components/PreferencesPrimitives";
import { ImportTicketRow } from "@/components/shows-list/ImportTicketRow";
import { SettingsExpandLine } from "./SettingsList";
import "./settings.css";

/** While the page is open, pick up a forwarded ticket or Gmail's code soon after it lands. */
const POLL_MS = 20_000;

const GMAIL_FILTER_EXAMPLE =
  "from:(ticketmaster.com OR axs.com OR dice.fm OR seatgeek.com OR eventbrite.com)";

/**
 * The "Ticket emails" row, ticket import by email forwarding: the user's private address, how to use
 * it, and the forwarded tickets waiting for review.
 *
 * Nothing exists until "Turn on" is pressed, which is the consent step: the
 * text above the button says forwarded mail is read by Groq. Mail arrives
 * with nobody signed in, so results wait here (and behind the notice on the
 * Shows page) until the user adds or dismisses them.
 *
 * Renders nothing on a server with no inbound mail domain configured, unless
 * tickets are still waiting from when it had one: those stay reviewable.
 */
export function TicketEmailsRow() {
  const utils = trpc.useUtils();
  const invalidateSidebarCounts = useInvalidateSidebarCounts();
  const status = trpc.emailForwarding.status.useQuery();
  const configured = status.data?.configured === true;
  const address = status.data?.address ?? null;
  const pending = trpc.emailForwarding.pending.useQuery(undefined, {
    enabled: status.data !== undefined,
    refetchInterval: address ? POLL_MS : false,
  });

  // Ticked state, as differences from the default (everything dated and not
  // already added), so a ticket that arrives while the page is open starts ticked.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  // Days the user gave for tickets whose email had none, by ticket id.
  const [typedDates, setTypedDates] = useState<Record<string, string>>({});
  const [confirmingRotate, setConfirmingRotate] = useState(false);

  const refresh = () =>
    Promise.all([
      utils.emailForwarding.status.invalidate(),
      utils.emailForwarding.pending.invalidate(),
      utils.emailForwarding.pendingCount.invalidate(),
    ]);
  const onError = (err: { message: string }) => toast.error(err.message);

  const enable = trpc.emailForwarding.enable.useMutation({
    onSuccess: () => void refresh(),
    onError,
  });
  const rotate = trpc.emailForwarding.rotate.useMutation({
    onSuccess: () => {
      setConfirmingRotate(false);
      toast.success("New address ready. The old one no longer works.");
      void refresh();
    },
    onError,
  });
  const disable = trpc.emailForwarding.disable.useMutation({
    onSuccess: () => {
      toast.success("Email forwarding turned off");
      void refresh();
    },
    onError,
  });
  // A selection larger than one call goes in batches: the batches still to
  // send, and the running totals for the one toast at the end.
  const importQueue = useRef<string[][]>([]);
  const importTotals = useRef({ imported: 0, failed: 0 });
  const dismissQueue = useRef<string[][]>([]);

  const datesFor = (ids: string[]) =>
    Object.fromEntries(ids.flatMap((id) => (typedDates[id] ? [[id, typedDates[id]]] : [])));

  const importTickets = trpc.emailForwarding.importTickets.useMutation({
    onSuccess: (result) => {
      importTotals.current.imported += result.imported;
      importTotals.current.failed += result.failed;
      const next = importQueue.current.shift();
      if (next) {
        importTickets.mutate({ ids: next, dates: datesFor(next), clientToday: localIsoDate() });
        return;
      }
      const { imported, failed } = importTotals.current;
      importTotals.current = { imported: 0, failed: 0 };
      if (imported > 0) {
        toast.success(`${imported} show${imported === 1 ? "" : "s"} added`);
      }
      if (failed > 0) {
        toast.error(`${failed} could not be added. Try again, or dismiss.`);
      }
      setOverrides({});
      void refresh();
      void utils.shows.invalidate();
      void invalidateSidebarCounts();
    },
    onError: (err) => {
      // Earlier batches may have gone through: show what is left.
      importQueue.current = [];
      importTotals.current = { imported: 0, failed: 0 };
      onError(err);
      void refresh();
      void utils.shows.invalidate();
      void invalidateSidebarCounts();
    },
  });
  const dismiss = trpc.emailForwarding.dismiss.useMutation({
    onSuccess: () => {
      const next = dismissQueue.current.shift();
      if (next) {
        dismiss.mutate({ ids: next });
        return;
      }
      setOverrides({});
      void refresh();
    },
    onError: (err) => {
      dismissQueue.current = [];
      onError(err);
      void refresh();
    },
  });
  const dismissConfirmation = trpc.emailForwarding.dismissConfirmation.useMutation({
    onSuccess: () => void refresh(),
    onError,
  });

  if (!status.data) return null;

  const tickets = pending.data?.tickets ?? [];
  const news = pending.data?.updates ?? [];
  const unread = pending.data?.unread ?? [];
  const confirmation = configured ? (pending.data?.confirmation ?? null) : null;
  if (!configured && tickets.length + news.length === 0) return null;
  const isSelected = (t: { id: string; duplicate: boolean; date: string | null }) =>
    overrides[t.id] ?? (!t.duplicate && Boolean(t.date ?? typedDates[t.id]));
  const selectedIds = tickets.filter(isSelected).map((t) => t.id);
  // One with no date can be dismissed, but not added until it is given one.
  const addableIds = tickets
    .filter((t) => isSelected(t) && (t.date ?? typedDates[t.id]))
    .map((t) => t.id);
  const busy = importTickets.isPending || dismiss.isPending;

  function addSelected() {
    const [first, ...rest] = chunk(addableIds, EMAIL_IMPORT_BATCH_SIZE);
    if (!first) return;
    importQueue.current = rest;
    importTotals.current = { imported: 0, failed: 0 };
    importTickets.mutate({ ids: first, dates: datesFor(first), clientToday: localIsoDate() });
  }

  function dismissSelected() {
    const [first, ...rest] = chunk(selectedIds, EMAIL_IMPORT_BATCH_SIZE);
    if (!first) return;
    dismissQueue.current = rest;
    dismiss.mutate({ ids: first });
  }

  async function copyAddress() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Address copied");
    } catch {
      toast.error("Could not copy. Select the address and copy it by hand.");
    }
  }

  return (
    <SettingsExpandLine
      id="email-forwarding"
      testId="email-forwarding"
      icon={Ticket}
      label="Ticket emails"
      detail={
        confirmation
          ? "Gmail is asking to confirm"
          : news.length + unread.length > 0
            ? `${tickets.length + news.length + unread.length} to review`
          : tickets.length > 0
            ? `${tickets.length} ticket${tickets.length === 1 ? "" : "s"} to review`
            : address
              ? "Forwarding is on"
              : "Forwarding is off"
      }
    >
      {address ? (
        <>
          <div className="set-address">
            <code className="set-address__value" data-testid="forwarding-address">
              {address.split(/(?<=[+@])/).map((part, i) => (
                <Fragment key={part}>
                  {i > 0 && <wbr />}
                  {part}
                </Fragment>
              ))}
            </code>
            <Button
              variant="soft"
              size="sm"
              icon={<Copy size={14} aria-hidden="true" />}
              onClick={() => void copyAddress()}
            >
              Copy
            </Button>
          </div>
          <p className="set-note">
            {status.data.receivedToday} of {status.data.dailyCap} emails used today. Keep this
            address to yourself: anyone who has it can send tickets to your review list.
          </p>
        </>
      ) : !configured ? (
        <p className="set-note">
          Email forwarding is not set up on this server any more. These tickets arrived while it
          was.
        </p>
      ) : (
        <>
          <p className="set-note">
            Forward your ticket emails and they show up here to add. Turning this on gives you a
            private address. Mail you forward to it is sent to{" "}
            <strong>Groq</strong>, a third-party AI provider, to pull out ticket details,
            presale times and codes, and news from the venue. Showbook keeps what it finds, not the
            email. See the{" "}
            <a href="/privacy" target="_blank" rel="noreferrer">
              privacy policy
            </a>
            .
          </p>
          <div className="set-actions">
            <Button
              variant="ink"
              disabled={enable.isPending}
              onClick={() => enable.mutate()}
              data-testid="forwarding-enable"
            >
              {enable.isPending ? "Turning on…" : "Turn on"}
            </Button>
          </div>
        </>
      )}

      {confirmation && (
        <div className="set-callout" role="status" data-testid="forwarding-confirmation">
          <p className="set-callout__title">Gmail is asking to confirm forwarding</p>
          <p className="set-note">
            {confirmation.requester
              ? `${confirmation.requester} asked to forward mail here. `
              : ""}
            {confirmation.code ? "Enter this code in Gmail" : "Open the link to confirm"}
            {confirmation.code && confirmation.url ? ", or open the link." : "."}
          </p>
          {confirmation.code && <code className="set-callout__code">{confirmation.code}</code>}
          <div className="set-actions">
            {confirmation.url && (
              <Button variant="ink" size="sm" href={confirmation.url} target="_blank" rel="noreferrer">
                Open confirmation link
              </Button>
            )}
            <Button
              variant="soft"
              size="sm"
              disabled={dismissConfirmation.isPending}
              onClick={() => dismissConfirmation.mutate({ id: confirmation.id })}
            >
              Done
            </Button>
          </div>
        </div>
      )}

      {unread.length > 0 && (
        <div className="sl-imp__list" role="list" aria-label="Emails that couldn’t be read" data-testid="forwarding-unread">
          {unread.map((item) => (
            <div key={item.id} className="sl-imp__line" role="listitem">
              <span className="sl-imp__row">
                <span className="sl-imp__main">
                  <span className="sl-imp__name">{UNREAD_WORDS.label}</span>
                  <span className="sl-imp__meta">{receivedAtLine(item.receivedAt)}</span>
                </span>
              </span>
              <Link href={`/add/email/${item.id}`} className="sl-imp__review" aria-label={`Open the email, ${receivedAtLine(item.receivedAt).toLowerCase()}`}>
                Open
              </Link>
            </div>
          ))}
        </div>
      )}

      {news.length > 0 && (
        <div data-testid="forwarding-news">
          <p className="set-group-label">News about your shows</p>
          <div className="sl-imp__list" role="list" aria-label="Emails about your shows">
            {news.map((item) => (
              <div key={item.id} className="sl-imp__line" role="listitem">
                <span className="sl-imp__row">
                  <span className="sl-imp__main">
                    <span className="sl-imp__name">{item.production_name ?? item.headliner}</span>
                    <span className="sl-imp__meta">{[newsLabel(item), item.venue_name].filter(Boolean).join(", ")}</span>
                  </span>
                </span>
                <Link
                  href={`/add/news/${item.id}`}
                  className="sl-imp__review"
                  aria-label={`Review ${newsLabel(item).toLowerCase()} for ${item.production_name ?? item.headliner}`}
                >
                  Review
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {tickets.length > 0 && (
        <div data-testid="forwarding-pending">
          <p className="set-group-label">
            {tickets.length} forwarded ticket{tickets.length === 1 ? "" : "s"} to review
          </p>
          <div className="sl-imp__list" role="group" aria-label="Forwarded tickets">
            {tickets.map((ticket) => (
              <ImportTicketRow
                key={ticket.id}
                ticket={ticket}
                checked={isSelected(ticket)}
                onToggle={() =>
                  setOverrides((prev) => ({ ...prev, [ticket.id]: !isSelected(ticket) }))
                }
                duplicate={ticket.duplicate && !ticket.unsure}
                reviewHref={`/add/import/${ticket.id}`}
                typedDate={typedDates[ticket.id]}
                onTypedDateChange={(date) =>
                  setTypedDates((prev) => ({ ...prev, [ticket.id]: date }))
                }
              />
            ))}
          </div>
          <div className="sl-imp__actions sl-imp__actions--end">
            <Button
              variant="soft"
              disabled={selectedIds.length === 0 || busy}
              onClick={dismissSelected}
            >
              Dismiss
            </Button>
            <Button
              variant="ink"
              disabled={addableIds.length === 0 || busy}
              onClick={addSelected}
            >
              {importTickets.isPending ? "Adding…" : `Add selected (${addableIds.length})`}
            </Button>
          </div>
        </div>
      )}

      {address && (
        <div className="set-howtos">
          <details className="set-howto">
            <summary>Forward one email</summary>
            <p>
              Forward a ticket confirmation to the address above from any mail app. It appears
              here within a minute or so, ready to add.
            </p>
          </details>
          <details className="set-howto">
            <summary>Forward automatically from Gmail</summary>
            <ol>
              <li>
                In Gmail on a computer, open Settings, then See all settings, then Forwarding and
                POP/IMAP. Choose Add a forwarding address and paste the address above.
              </li>
              <li>
                Gmail emails a confirmation code to that address. It appears here: type the
                code into Gmail, or open the confirmation link.
              </li>
              <li>
                Leave &quot;Disable forwarding&quot; selected so the rest of your mail stays put.
                Then, under Filters and blocked addresses, create a filter for your ticket
                senders, for example <code>{GMAIL_FILTER_EXAMPLE}</code>, and tick Forward it to
                with this address.
              </li>
            </ol>
          </details>
        </div>
      )}

      {address && (
        <div className="set-list">
          <SettingRow
            label="New address"
            description="Replaces this address. Use it if the address got out; update any Gmail filter afterwards."
          >
            {confirmingRotate ? (
              <>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={rotate.isPending}
                  onClick={() => rotate.mutate()}
                >
                  {rotate.isPending ? "Replacing…" : "Replace it"}
                </Button>
                <Button variant="soft" size="sm" onClick={() => setConfirmingRotate(false)}>
                  Keep it
                </Button>
              </>
            ) : (
              <Button variant="soft" size="sm" onClick={() => setConfirmingRotate(true)}>
                New address
              </Button>
            )}
          </SettingRow>
          <SettingRow
            label="Turn off"
            description="Deletes the address. Mail sent to it is dropped; tickets already here stay."
          >
            <Button
              variant="soft"
              size="sm"
              disabled={disable.isPending}
              onClick={() => disable.mutate()}
            >
              Turn off
            </Button>
          </SettingRow>
        </div>
      )}
    </SettingsExpandLine>
  );
}
