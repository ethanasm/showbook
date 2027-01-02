import type { ShowPart } from "@showbook/api";

const NAMES: Record<ShowPart, string> = {
  lineup: "lineup",
  setlists: "setlist",
  venue: "venue",
  date: "date",
  tickets: "ticket status",
  seat: "seat",
  price: "price",
  ticketCount: "number of tickets",
  tour: "tour",
  notes: "note",
};

/** Why something typed here isn't on the show after saving it again. */
export function keptNewerMessage(parts: ShowPart[]): string {
  const names = new Intl.ListFormat("en").format(parts.map((part) => NAMES[part]));
  return `Saved. We kept the newer ${names} already on this show.`;
}
