"use client";

import "./states.css";

interface CenteredMessageProps {
  children: React.ReactNode;
  tone?: "error";
}

/**
 * A short line of status centred in the content area: "Loading show…",
 * "Failed to load venues." Errors read in `--danger` and are announced.
 */
export function CenteredMessage({ children, tone }: CenteredMessageProps) {
  return (
    <div
      className={`dbk-msg${tone === "error" ? " dbk-msg--error" : ""}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}
