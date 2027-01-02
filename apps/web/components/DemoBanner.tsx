"use client";

import { signOut } from "next-auth/react";
import "./demo-banner.css";

/** Shown on every page of the shared demo account. */
export function DemoBanner() {
  return (
    <aside className="demo-banner" aria-label="Demo">
      <p>Demo &middot; Changes won&apos;t be saved.</p>
      <button type="button" onClick={() => void signOut({ callbackUrl: "/" })}>
        Sign in
      </button>
    </aside>
  );
}
