"use client";

import { CalendarDays } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { TileRow } from "./parts";
import { useShowSchedule } from "./useShowSchedule";

/** Opens the private calendar from a show. */
export function PrivateCalendarRow({ showId }: { showId: string }) {
  const calendar = useShowSchedule(showId)?.calendar;
  if (!calendar) return null;
  return <TileRow icon={CalendarDays} label="Private calendar" detail={calendar.label} href={`/shows/${showId}/calendar`} />;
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
