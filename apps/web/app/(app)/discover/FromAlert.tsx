"use client";

import { useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { NOTICE_PAGE } from "@showbook/shared";
import { Button } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import type { Announcement } from "./types";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The listing an alert led to (`?show=`), over the feed: it can be anywhere in it, or not at all. */
export function FromAlert({ id, row }: { id: string | null; row: (item: Announcement) => ReactNode }) {
  const [closed, setClosed] = useState<string | null>(null);
  const wanted = id && UUID.test(id) && id !== closed ? id : null;
  const { data, isError, isFetching, fetchStatus, refetch } = trpc.discover.one.useQuery(
    { announcementId: wanted ?? "" },
    { enabled: wanted !== null },
  );
  if (!wanted) return null;
  // Offline, the request waits without failing.
  const failed = data === undefined && ((isError && !isFetching) || fetchStatus === "paused");
  return (
    <section className="discover-from-alert" aria-labelledby="discover-from-alert" data-testid="discover-from-alert">
      <header>
        <h2 id="discover-from-alert">{NOTICE_PAGE.fromAlert}</h2>
        <button
          type="button"
          onClick={() => {
            setClosed(wanted);
            const url = new URL(window.location.href);
            url.searchParams.delete("show");
            window.history.replaceState(window.history.state, "", url);
          }}
          aria-label="Close"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      {data ? (
        <div className="discover-list">{row(data as unknown as Announcement)}</div>
      ) : (
        <p role="status">{failed ? NOTICE_PAGE.findFailed : data === null ? NOTICE_PAGE.off : NOTICE_PAGE.finding}</p>
      )}
      {failed && (
        <Button variant="soft" onClick={() => void refetch()}>
          {NOTICE_PAGE.retry}
        </Button>
      )}
    </section>
  );
}
