"use client";

import { useState } from "react";
import { notFound } from "next/navigation";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@showbook/api";
import { toast } from "sonner";
import { CalendarCheck, CalendarDays, CalendarPlus, Copy, Lock } from "lucide-react";
import { Button, Modal, QueryBoundary } from "@/components/design-system";
import { trpc } from "@/lib/trpc";
import { Note, SmallPage, TextAction } from "./parts";

type Calendar = NonNullable<inferRouterOutputs<AppRouter>["schedule"]["calendar"]>;

/** The private calendar feed. With `showId` it says what that show does to it. */
export function PrivateCalendar({ showId }: { showId?: string }) {
  const query = trpc.schedule.calendar.useQuery({ showId });
  if (query.data === null) notFound();
  return (
    <SmallPage title="Private calendar" back={showId ? `/shows/${showId}` : "/preferences"}>
      <QueryBoundary query={query} loadingLabel="Loading your calendar…" errorLabel="Couldn't load your calendar.">
        {(calendar) => calendar && <CalendarCard calendar={calendar} />}
      </QueryBoundary>
    </SmallPage>
  );
}

function CalendarCard({ calendar }: { calendar: Calendar }) {
  const utils = trpc.useUtils();
  const [revoking, setRevoking] = useState(false);
  const refresh = () => utils.schedule.invalidate();
  const subscribe = trpc.schedule.subscribe.useMutation({
    onSuccess: async ({ url }) => {
      await refresh();
      // Calendar apps answer this address. Without one, the link can be copied.
      window.location.href = url.replace(/^https?:/, "webcal:");
    },
  });
  const revoke = trpc.schedule.revoke.useMutation({
    onSuccess: async () => {
      await refresh();
      setRevoking(false);
      toast.success("Calendar link revoked");
    },
  });

  const { tier, url, show } = calendar;
  const live = tier !== "none" && url !== null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url!);
      toast.success("Private link copied");
    } catch {
      toast.error("Your browser didn't allow copying. Try again.");
    }
  }

  return (
    <>
      <section className="sch-card" data-testid="private-calendar">
        {show && (
          <div className="sch-head">
            <h2>{show.title}</h2>
            <p className="sch-small">{show.line}</p>
          </div>
        )}
        {show?.conflict && (
          <>
            <Note icon={CalendarDays} title={show.conflict.title}>
              {show.conflict.detail}
            </Note>
            <TextAction href={`/shows/${show.conflict.showId}`}>Check other show</TextAction>
          </>
        )}
        {live && (
          <Note icon={CalendarCheck} title="Feed updated" ok>
            Showbook published the latest change. Your calendar app sets its refresh schedule.
          </Note>
        )}
        <p className="sch-text">
          {tier === "pass"
            ? "Only this show is included."
            : tier === "pro"
              ? "Your ticketed shows appear in one private feed."
              : "Calendar sync needs Pro or a Show Pass."}
        </p>
        <p className="sch-small">
          Showbook checks other tickets in your logbook for conflicts. It never reads your device calendar.
        </p>
        {tier === "none" && <TextAction href="/preferences/subscription">See options</TextAction>}
        {tier !== "none" && !url && (
          <Button
            variant="accent"
            icon={<CalendarPlus aria-hidden="true" />}
            disabled={subscribe.isPending}
            onClick={() => subscribe.mutate()}
          >
            Subscribe privately
          </Button>
        )}
        {live && (
          <Button variant="soft" icon={<Copy aria-hidden="true" />} onClick={() => void copy()}>
            Copy private link
          </Button>
        )}
        {url && (
          <TextAction icon={Lock} onClick={() => setRevoking(true)}>
            Revoke link
          </TextAction>
        )}
      </section>
      <p className="sch-small">Anyone with your private link can read the feed. Keep it to yourself.</p>
      {revoking && (
        <Modal title="Revoke calendar link?" size="sm" onClose={() => setRevoking(false)}>
          <div className="sch-form">
            <p className="sch-text">
              The old address will stop receiving updates. Existing copies may stay in calendar apps.
            </p>
            <div className="sch-actions">
              <Button variant="danger" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
                Revoke link
              </Button>
              <Button variant="soft" onClick={() => setRevoking(false)}>
                Keep link
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
