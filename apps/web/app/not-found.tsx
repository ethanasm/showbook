import Link from "next/link";
import { Button } from "@/components/design-system/Button";
import { EmptyState } from "@/components/design-system/EmptyState";
import { ShowbookMark } from "@/components/design-system/ShowbookMark";
import { ThemeProvider } from "@/components/design-system/ThemeProvider";
import "@/components/design-system/states.css";

export default function AppNotFound() {
  // Root not-found.tsx renders outside the (app) AppShell, so it brings
  // its own theme, landmark and a way back to the app.
  return (
    <ThemeProvider>
      <main className="dbk-errpage dbk-errpage--standalone">
        <Link href="/home" className="dbk-errpage__brand" aria-label="Showbook home">
          <ShowbookMark size={28} />
          showbook
        </Link>
        <EmptyState
          kind="shows"
          headingLevel={1}
          title="Couldn't find that page"
          body="The link you followed doesn't lead anywhere we know about. Try one of these instead."
          action={
            <>
              <Button variant="ink" href="/home">
                Home
              </Button>
              <Button variant="soft" href="/shows?view=upcoming">
                Upcoming shows
              </Button>
              <Button variant="soft" href="/shows?view=past">
                Past shows
              </Button>
            </>
          }
        />
      </main>
    </ThemeProvider>
  );
}
