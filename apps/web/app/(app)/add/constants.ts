import { KIND_GLYPHS, KIND_LABELS } from "@showbook/shared";
import type { ShowKind } from "@/components/design-system";

export const KIND_CONFIG: {
  kind: ShowKind;
  label: string;
  icon: string;
}[] = (["concert", "theatre", "comedy", "festival"] as const).map((k) => ({
  kind: k,
  label: KIND_LABELS[k],
  icon: KIND_GLYPHS[k],
}));
