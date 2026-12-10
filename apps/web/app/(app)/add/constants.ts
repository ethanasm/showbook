import { KIND_GLYPHS, KIND_LABELS } from "@showbook/shared";
import type { ShowKind } from "@/components/design-system";

const ENRICHMENT_HINTS: Record<ShowKind, string> = {
  concert: "setlist.fm",
  theatre: "playbill",
  comedy: "tour · material",
  festival: "multi-day lineup",
};

export const KIND_CONFIG: {
  kind: ShowKind;
  label: string;
  icon: string;
  enrichmentHint: string;
}[] = (["concert", "theatre", "comedy", "festival"] as const).map((k) => ({
  kind: k,
  label: KIND_LABELS[k],
  icon: KIND_GLYPHS[k],
  enrichmentHint: ENRICHMENT_HINTS[k],
}));

export const IMPORT_SOURCES = [
  { tag: "url", label: "Ticketmaster URL", sub: "paste a link" },
  { tag: "pdf", label: "PDF ticket", sub: "drag or upload" },
  { tag: "mail", label: "Gmail receipts", sub: "scan inbox" },
];

export const sans = "var(--font-geist-sans), sans-serif";
