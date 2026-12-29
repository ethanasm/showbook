"use client";

import { BootFallback } from "@/components/BootFallback";
import { Button } from "@/components/design-system/Button";
import { EmptyState } from "@/components/design-system/EmptyState";
import { ThemeProvider } from "@/components/design-system/ThemeProvider";
import "./globals.css";
import "@/components/design-system/states.css";

/**
 * Replaces the root layout when it throws, so it carries its own <html>,
 * stylesheet and theme. Uses the system font because the Figtree loader
 * lives in the layout that just failed.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "var(--bg)", color: "var(--ink)" }}>
        {/* React is running, so the "didn't finish loading" bar must not appear. */}
        <BootFallback />
        <ThemeProvider>
          <main className="dbk-errpage dbk-errpage--standalone">
            <div className="dbk-errpage__brand">showbook</div>
            <EmptyState
              kind="error"
              headingLevel={1}
              title="Something broke badly."
              body="The app couldn't recover on its own. Try reloading. If the page still doesn't come back, sign out and back in."
              action={
                <>
                  <Button variant="ink" onClick={() => reset()}>
                    Reload
                  </Button>
                  {error.digest ? (
                    <span className="dbk-errpage__ref">ref: {error.digest}</span>
                  ) : null}
                </>
              }
            />
          </main>
        </ThemeProvider>
      </body>
    </html>
  );
}
