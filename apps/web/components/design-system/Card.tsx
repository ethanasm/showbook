import type { HTMLAttributes } from "react";
import "./datebook.css";

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={["dbk-card", className].filter(Boolean).join(" ")}
      {...rest}
    />
  );
}
