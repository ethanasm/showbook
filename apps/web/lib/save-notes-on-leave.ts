import superjson from "superjson";

/**
 * Send a show's notes while the page is being closed or reloaded. The normal
 * tRPC call waits for a timer before it goes out, and the browser cancels it
 * with the page; a keepalive request is sent anyway.
 */
export function saveNotesOnLeave(showId: string, notes: string): void {
  void fetch("/api/trpc/shows.setNotes", {
    method: "POST",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(superjson.serialize({ showId, notes })),
  }).catch(() => {
    // The page is gone, so there is nobody to tell.
  });
}
