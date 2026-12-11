import type { ReactNode } from "react";
import type { Kind } from "@showbook/shared";
import "./datebook.css";

export type TagTone = "neutral" | "positive" | Kind;

export function Tag({
  tone = "neutral",
  children,
}: {
  tone?: TagTone;
  children: ReactNode;
}) {
  const kindTone = tone !== "neutral" && tone !== "positive";
  return (
    <span
      className={`dbk-tag dbk-tag--${tone}${kindTone ? ` dbk-tone--${tone}` : ""}`}
    >
      {children}
    </span>
  );
}
