/**
 * Formatting shared by the Venues and Artists screens (list and detail).
 * Pure, so the screens stay thin and these stay unit-tested.
 */
import type { TagTone } from "@/components/design-system/Tag";

/** Names the external catalogues a row is linked to, as plain text. */
export function linkedSources(
  sources: Array<[label: string, linked: boolean]>,
): string {
  const on = sources.filter(([, linked]) => linked).map(([label]) => label);
  return on.length > 0 ? on.join(", ") : "Not linked";
}

export interface ActivityPart {
  text: string;
  upcoming: boolean;
}

/** "3 past", "1 upcoming", or both; empty when the artist has no shows. */
export function activityParts(
  pastShowsCount: number,
  futureShowsCount: number,
): ActivityPart[] {
  const parts: ActivityPart[] = [];
  if (pastShowsCount > 0) parts.push({ text: `${pastShowsCount} past`, upcoming: false });
  if (futureShowsCount > 0)
    parts.push({ text: `${futureShowsCount} upcoming`, upcoming: true });
  return parts;
}

const ON_SALE_LABELS: Record<string, string> = {
  announced: "Announced",
  presale: "Presale",
  on_sale: "On sale",
  sold_out: "Sold out",
  cancelled: "Cancelled",
};

/** Sentence-case label for an announcement's on-sale status. */
export function onSaleLabel(status: string): string {
  return ON_SALE_LABELS[status] ?? status.replace(/_/g, " ");
}

/** Tag tone for an on-sale status: green when you can buy now. */
export function onSaleTone(status: string): TagTone {
  return status === "on_sale" ? "positive" : "neutral";
}

/** "Concert, with Cindy and Sea Lemon" — the kind, then any support acts. */
export function kindWithSupport(
  kindLabel: string,
  support: readonly string[] | null | undefined,
): string {
  const acts = (support ?? []).filter(Boolean);
  if (acts.length === 0) return kindLabel;
  return `${kindLabel}, with ${acts.join(", ")}`;
}

/** "$35", "$18/ea" for more than one ticket, or null when unknown. */
export function paidPerTicket(
  pricePaid: string | number | null | undefined,
  ticketCount: number | null | undefined,
): string | null {
  if (pricePaid == null || pricePaid === "") return null;
  const total = typeof pricePaid === "number" ? pricePaid : parseFloat(pricePaid);
  if (!Number.isFinite(total)) return null;
  const count = ticketCount && ticketCount > 0 ? ticketCount : 1;
  return `$${Math.round(total / count)}${count > 1 ? "/ea" : ""}`;
}

/** The year of an ISO date, or "" when there is none. */
export function yearOf(date: string | null | undefined): string {
  const m = /^(\d{4})-/.exec(date ?? "");
  return m ? m[1]! : "";
}

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function monthDay(date: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return null;
  const month = MONTHS[Number(m[2]) - 1];
  return month ? `${month} ${Number(m[3])}` : null;
}

/**
 * Second line of a show you logged: "Concert, 2025", or for a run of
 * nights "Festival, Aug 7 to Aug 9, 2024".
 */
export function historySubline(
  kindLabel: string,
  date: string | null | undefined,
  endDate: string | null | undefined,
): string {
  const year = yearOf(date);
  if (date && endDate && endDate !== date) {
    const from = monthDay(date);
    const to = monthDay(endDate);
    if (from && to) return `${kindLabel}, ${from} to ${to}${year ? `, ${year}` : ""}`;
  }
  return year ? `${kindLabel}, ${year}` : kindLabel;
}
