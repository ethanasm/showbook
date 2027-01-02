"use client";

import { useState, type ReactNode } from "react";
import { ArrowUpRight, Bell, BellOff, CalendarSync, ChevronDown, ClockAlert } from "lucide-react";
import { remindableSales, saleCard, saleCardStaysFor, WATCH_TITLE } from "@showbook/shared";
import { Button } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { AlertNote } from "./AlertNote";
import { SaleReminderDialog } from "./SaleReminderDialog";
import "./alerts.css";

const ICONS = { moved: CalendarSync, delayed: ClockAlert, silent: BellOff };

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

/**
 * When tickets for a watched show go on sale, and a reminder for it. Renders
 * `children` while the alert screens are off (`SHOW_ALERTS`) or when there is
 * nothing to say. Phone twin: `apps/mobile/components/alerts/SaleCard.tsx`.
 */
export function SaleCard({
  showId,
  lead,
  children = null,
}: {
  showId: string;
  /** How far off the show is, where the card has no sale date to lead with. */
  lead?: string;
  children?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const { data } = trpc.sales.forShow.useQuery({ showId }, {
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => saleCardStaysFor(state.data),
  });
  const card = data ? saleCard(data) : null;
  if (!data || !card) return children;
  const lines = lead && card.title === WATCH_TITLE ? [lead, ...card.lines] : card.lines;
  const remind = card.main === "remind" || card.main === "edit";

  return (
    <section className="al-card" aria-labelledby="sale-card-title" data-testid="sale-card">
      <h2 id="sale-card-title">{card.title}</h2>
      {card.notes.map((note) => (
        <AlertNote
          key={note.kind}
          icon={ICONS[note.kind]}
          title={note.title}
          text={note.text}
        />
      ))}
      {card.when && <p className="al-when">{card.when}</p>}
      {lines.map((line, i) => (
        <p key={line} className={i === 0 ? "al-line" : "al-small"}>
          {line}
        </p>
      ))}
      {remind ? (
        <Button
          variant="accent"
          className="al-main"
          icon={<Bell aria-hidden="true" />}
          onClick={() => setEditing(true)}
          aria-haspopup="dialog"
          data-testid="sale-remind"
        >
          {card.mainLabel}
        </Button>
      ) : card.main === "official" ? (
        <Button
          variant="accent"
          className="al-main"
          icon={<ArrowUpRight aria-hidden="true" />}
          href={data.officialUrl!}
          {...external}
          data-testid="sale-official"
        >
          {card.mainLabel}
        </Button>
      ) : null}
      {card.resale && (
        <Button variant="soft" className="al-main" href={`/shows/${showId}/resale`} data-testid="sale-resale">
          Check resale
        </Button>
      )}
      {card.windows.length > 0 && (
        <details className="al-more">
          <summary>
            All sale windows
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <ul className="al-rows">
            {card.windows.map((w) => (
              <li key={w.id}>
                <span>{w.label}</span>
                <strong>{w.value}</strong>
              </li>
            ))}
          </ul>
          {card.windowsNote && <p className="al-small">{card.windowsNote}</p>}
        </details>
      )}
      {remind && data.officialUrl && (
        <a className="al-link" href={data.officialUrl} {...external}>
          <ArrowUpRight size={18} aria-hidden="true" />
          Official event page
        </a>
      )}
      {editing && (
        <SaleReminderDialog
          showId={showId}
          sales={remindableSales(data.sales)}
          nextId={data.nextId}
          hasPhone={data.hasPhone}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}
