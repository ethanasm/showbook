import type { CSSProperties, ReactNode } from "react";
import "./design-system/states.css";

/**
 * Route-level loading skeletons. Each variant is the shape of its
 * screen's Datebook layout (C-Home, C-Discover, C-Shows, C-Show, C-Map,
 * C-Venues/C-Artists, C-Preferences), so the page doesn't jump when the
 * data lands. Width classes are CSS only (`states.css`).
 */
export type SkeletonVariant =
  | "default"
  | "home"
  | "discover"
  | "shows"
  | "show"
  | "map"
  | "list"
  | "preferences"
  | "admin"
  /** @deprecated use "list" */
  | "table"
  /** @deprecated use "home" */
  | "hero";

function B({
  className = "",
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return <span className={`dbk-skel__b ${className}`} style={style} />;
}

function Head({ chips = 0 }: { chips?: number }) {
  return (
    <>
      <div className="dbk-skel__head">
        <B className="dbk-skel__title" />
        <B className="dbk-skel__line" />
      </div>
      {chips > 0 && (
        <div className="dbk-skel__chips">
          {Array.from({ length: chips }, (_, i) => (
            <B key={i} className="dbk-skel__chip" />
          ))}
        </div>
      )}
    </>
  );
}

function Rows({ count, button = false }: { count: number; button?: boolean }) {
  return (
    <div className="dbk-skel__rows">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="dbk-skel__row">
          <B className="dbk-skel__tile" />
          <div className="dbk-skel__row-text">
            <B className="dbk-skel__line" style={{ width: `${70 - (i % 3) * 12}%` }} />
            <B className="dbk-skel__line dbk-skel__line--short" />
          </div>
          {button && <B className="dbk-skel__chip" />}
        </div>
      ))}
    </div>
  );
}

function Cards({ count, className = "" }: { count: number; className?: string }) {
  return (
    <div className={`dbk-skel__grid ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="dbk-skel__card" />
      ))}
    </div>
  );
}

function body(variant: SkeletonVariant): ReactNode {
  switch (variant) {
    case "home":
    case "hero":
      return (
        <>
          <Head />
          <div className="dbk-skel__ticket" />
          <div className="dbk-skel__strip">
            {Array.from({ length: 7 }, (_, i) => (
              <B key={i} className="dbk-skel__tile" />
            ))}
          </div>
          <div className="dbk-skel__grid dbk-skel__grid--2">
            <Rows count={3} />
            <Rows count={3} />
          </div>
        </>
      );
    case "discover":
      return (
        <>
          <Head chips={5} />
          <div className="dbk-skel__split dbk-skel__split--wide-panel">
            <Rows count={6} button />
            <div className="dbk-skel__side">
              <div className="dbk-skel__card" />
              <div className="dbk-skel__card" />
            </div>
          </div>
        </>
      );
    case "shows":
      return (
        <>
          <Head chips={4} />
          <B className="dbk-skel__search" />
          <B className="dbk-skel__line dbk-skel__line--short" />
          <Rows count={6} />
        </>
      );
    case "show":
      return (
        <>
          <div className="dbk-skel__ticket" />
          <div className="dbk-skel__chips">
            {Array.from({ length: 4 }, (_, i) => (
              <B key={i} className="dbk-skel__chip" />
            ))}
          </div>
          <div className="dbk-skel__split">
            <div className="dbk-skel__grid">
              <div className="dbk-skel__card" />
              <div className="dbk-skel__card" />
            </div>
            <div className="dbk-skel__side">
              <div className="dbk-skel__card" />
            </div>
          </div>
        </>
      );
    case "list":
    case "table":
      return (
        <>
          <Head chips={3} />
          <B className="dbk-skel__search" />
          <Cards count={6} className="dbk-skel__grid--cards" />
        </>
      );
    case "preferences":
      return (
        <>
          <Head />
          <Cards count={3} />
        </>
      );
    case "admin":
      return (
        <>
          <Head />
          <Cards count={3} />
          <Rows count={4} />
        </>
      );
    default:
      return (
        <>
          <Head />
          <Rows count={4} />
        </>
      );
  }
}

export function PageSkeleton({ variant = "default" }: { variant?: SkeletonVariant }) {
  if (variant === "map") {
    return (
      <div
        role="status"
        aria-label="Loading"
        className="dbk-skel dbk-skel--map"
        data-testid="page-skeleton"
        data-variant="map"
      >
        <span className="dbk-skel__b dbk-skel__map" />
        <div className="dbk-skel__chips dbk-skel__map-chips">
          {Array.from({ length: 4 }, (_, i) => (
            <B key={i} className="dbk-skel__chip" style={{ background: "var(--float)" }} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div
      role="status"
      aria-label="Loading"
      className="dbk-skel"
      data-testid="page-skeleton"
      data-variant={variant}
      // Settings is one 640 column, so its skeleton is too.
      style={variant === "preferences" ? { maxWidth: 704, marginInline: "auto" } : undefined}
    >
      {body(variant)}
    </div>
  );
}
