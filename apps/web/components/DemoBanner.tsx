"use client";

import { signOut } from "next-auth/react";
import "./demo-banner.css";

/** Shown on every page of the shared demo account. */
export function DemoBanner() {
  return (
    <aside className="demo-banner" aria-label="Demo">
      <p>You&apos;re looking around the demo. Changes aren&apos;t saved.</p>
      <button type="button" onClick={() => void signOut({ callbackUrl: "/signin" })}>
        Sign in to start your own
      </button>
    </aside>
  );
}
