"use client";

import { deriveInitials } from "@/lib/initials";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { TopBar } from "@/components/design-system/TopBar";
import { NAV_ITEMS, BOTTOM_NAV_ITEMS } from "@/components/design-system/nav-items";
import { ThemeProvider } from "@/components/design-system/ThemeProvider";
import { PrefsServerSync } from "@/components/PrefsServerSync";
import { GlobalSearch, openGlobalSearch } from "@/components/GlobalSearch";
import { DemoBanner } from "@/components/DemoBanner";
import { ThanksForSubscribing } from "@/components/ThanksForSubscribing";
import { trpc } from "@/lib/trpc";
import { DemoProvider } from "@/lib/demo-context";
import { isDemoUserId } from "@showbook/shared";
import { useSession } from "next-auth/react";
import type { ReactNode } from "react";

function pathnameToNavId(pathname: string): string {
  const segment = pathname.split("/")[1] ?? "home";
  if (NAV_ITEMS.some((item) => item.id === segment)) return segment;
  if (BOTTOM_NAV_ITEMS.some((item) => item.id === segment)) return segment;
  return "";
}

interface ShellUser {
  id?: string;
  name?: string | null;
  email?: string | null;
}

export function AppShell({
  children,
  user,
  footer,
}: {
  children: ReactNode;
  user?: ShellUser;
  /** SiteFooter, rendered by the server layout so its year can't differ here. */
  footer: ReactNode;
}) {
  const pathname = usePathname();
  const activeId = pathnameToNavId(pathname);
  const { data: session } = useSession();

  // Use lightweight count procedures rather than `*.list().length` —
  // otherwise every page render fetches the full show/performer/venue list
  // (potentially thousands of rows with relations) just to read its length.
  const showsCountsQuery = trpc.shows.countsByMode.useQuery(undefined, { staleTime: 60_000 });
  const performersCountQuery = trpc.performers.count.useQuery(undefined, { staleTime: 60_000 });
  const venuesCountQuery = trpc.venues.count.useQuery(undefined, { staleTime: 60_000 });
  // `amIAdmin` is server-derived from the user's email + ADMIN_EMAILS allowlist.
  // Stale-time of 5 min keeps the sidebar quiet; the `/admin` page still does
  // its own server-side check on every navigation, so this is UX, not auth.
  const amIAdminQuery = trpc.admin.amIAdmin.useQuery(undefined, { staleTime: 5 * 60_000 });
  const isAdmin = amIAdminQuery.data?.isAdmin ?? false;

  const counts: Partial<Record<string, number>> = {};
  if (showsCountsQuery.data !== undefined) {
    // One Shows item, one number: what's coming up. Past shows are
    // history, not something to act on.
    counts.shows = showsCountsQuery.data.upcoming;
  }
  if (performersCountQuery.data !== undefined) counts.artists = performersCountQuery.data;
  if (venuesCountQuery.data !== undefined) counts.venues = venuesCountQuery.data;

  // Entering the demo is a client-side redirect, and the session provider still
  // holds the signed-out answer it fetched on the sign-in page. The layout's
  // copy is from this request.
  const sessionUser = session?.user ?? user;
  const isDemo = isDemoUserId(sessionUser?.id);
  const userName = sessionUser?.name ?? sessionUser?.email ?? undefined;
  const userInitials = deriveInitials(sessionUser?.name, sessionUser?.email);

  return (
    <DemoProvider isDemo={isDemo}>
      <ThemeProvider>
        <PrefsServerSync />
        <div className="app-shell">
          <a href="#main-content" className="skip-link">
            Skip to content
          </a>
          {isDemo ? <DemoBanner /> : null}
          <TopBar
            active={activeId}
            onSearchClick={openGlobalSearch}
            counts={counts}
            userName={userName}
            userInitials={userInitials}
            isAdmin={isAdmin}
          />
          <main id="main-content" className="app-shell__content">
            <GlobalSearch />
            <ThanksForSubscribing />
            {children}
            {/* SiteFooter hides under 900 (bottom nav fills its role) via
                the `.app-shell .site-footer` rule in globals.css. */}
            {footer}
          </main>
          <nav className="app-shell__bottom-bar" aria-label="Tabs" data-testid="bottom-bar">
            <div className="bottom-bar__inner">
              {BOTTOM_NAV_ITEMS.map((item) => {
                const isActive = activeId === item.id;
                const isAdd = item.isAddButton === true;
                return (
                  <Link
                    key={item.id}
                    href={`/${item.id}`}
                    className={`bottom-bar__item${isAdd ? " bottom-bar__item--add" : ""}${isActive && !isAdd ? " bottom-bar__item--active" : ""}`}
                    aria-label={isAdd ? item.label : undefined}
                    aria-current={isActive && !isAdd ? "page" : undefined}
                  >
                    {isAdd ? (
                      <item.icon size={26} strokeWidth={2.4} />
                    ) : (
                      <>
                        <span className="bottom-bar__icon">
                          <item.icon size={20} />
                        </span>
                        <span className="bottom-bar__label">{item.label}</span>
                      </>
                    )}
                  </Link>
                );
              })}
            </div>
          </nav>
        </div>
      </ThemeProvider>
    </DemoProvider>
  );
}
