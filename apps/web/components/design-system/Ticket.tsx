import type { CSSProperties, ReactNode } from "react";
import "./datebook.css";

export interface TicketProps {
  stub: ReactNode;
  /** Width of the stub beside the body, in px. Defaults to 240. */
  stubWidth?: number;
  children: ReactNode;
}

/**
 * The accent-filled ticket. It is accent in both themes on purpose; the
 * stub stacks under the body below 600 of the ticket's own width.
 */
export function Ticket({ stub, stubWidth, children }: TicketProps) {
  const style =
    stubWidth !== undefined
      ? ({ "--ticket-stub-w": `${stubWidth}px` } as CSSProperties)
      : undefined;
  return (
    <div className="dbk-ticket-host" style={style}>
      <div className="dbk-ticket">
        <div className="dbk-ticket__body">{children}</div>
        <div className="dbk-ticket__stub">{stub}</div>
      </div>
    </div>
  );
}
