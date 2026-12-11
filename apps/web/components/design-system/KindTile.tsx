import { KIND_LABELS } from "@/lib/kind-icons";
import type { Kind } from "@showbook/shared";
import "./datebook.css";

export function KindTile({
  kind,
  size = "md",
}: {
  kind: Kind;
  size?: "md" | "sm";
}) {
  const label = (KIND_LABELS as Record<string, string>)[kind] ?? kind;
  return (
    <span
      className={`dbk-tile dbk-tile--${kind} dbk-tone--${kind} dbk-tile__label${size === "sm" ? " dbk-tile--sm" : ""}`}
    >
      {label}
    </span>
  );
}
