"use client";

import type { ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { ShowRowLink } from "@/components/show-page/cards";
import { trpc } from "@/lib/trpc";
import { TileRow } from "./parts";
import { useShowSchedule } from "./useShowSchedule";

/** Opens the private calendar from a show. Without one, `children`: the file to add by hand. */
export function PrivateCalendarRow({ showId, children }: { showId: string; children?: ReactNode }) {
  const calendar = useShowSchedule(showId)?.calendar;
  if (!calendar) return children;
  return (
    <ShowRowLink
      icon={<CalendarDays size={20} />}
      title="Private calendar"
      sub={calendar.label}
      href={`/shows/${showId}/calendar`}
      testId="private-calendar-row"
    />
  );
}

/** Opens it from the Shows calendar, where it is about every show. */
export function PrivateCalendarEntry() {
  const calendar = trpc.schedule.calendar.useQuery({}).data;
  if (!calendar) return null;
  return (
    <TileRow
      icon={CalendarDays}
      label="Private calendar"
      detail={calendar.url ? "Feed updated · Check sync" : "See your shows in your own calendar app"}
      href="/preferences/calendar"
    />
  );
}
