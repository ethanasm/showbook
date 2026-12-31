import Link from "next/link";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";
import { ShowbookMark } from "@/components/design-system";

/**
 * Public-pages shell. Used by `/privacy`, `/terms`, `/support`,
 * `/account-deletion` and the `/oauth/authorize` consent card, all of which must be
 * reachable signed-out (linked from the home page, list-
 * unsubscribe destinations from the daily digest, etc.). Mounts no
 * SessionProvider — these pages don't need auth context.
 *
 * Visual treatment intentionally mirrors the home page's brand mark so a
 * user arriving from the email or footer feels they're on the same
 * surface. The consent page hides this header and carries the brand
 * link inside its card instead (`.public-shell:has(.mcp-consent)`).
 */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="public-shell">
      <header className="public-shell__header">
        <Link href="/" className="public-shell__brand" aria-label="Showbook home">
          <ShowbookMark size={22} />
          <span>showbook</span>
        </Link>
      </header>
      <main className="public-shell__main">{children}</main>
      <SiteFooter />
    </div>
  );
}
