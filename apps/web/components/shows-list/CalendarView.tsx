"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";
import type React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DateTile } from "@/components/design-system";
import { getHeadliner } from "@/lib/show-accessors";
import { useWidthClass } from "@/lib/useWidthClass";
import {
  MONTH_NAMES,
  type CalView,
  type ShowData,
  getDaysInMonth,
  getFirstDayOfWeek,
} from "./helpers";
import "@/components/design-system/datebook.css";
import "./shows-list.css";

/**
 * Calendar view for the Shows page. Two sub-views:
 *   - "month": a day grid with event labels (dots under 600, where a tap
 *     picks a day and lists it below), plus "This month and next".
 *   - "year": 12 mini months with a dot per show day; a click opens
 *     that month.
 *
 * `shows` is the list rendered as events; `allShows` is the unfiltered
 * list used for the navigable year bounds, so a year filter in the
 * toolbar doesn't shrink the range.
 */
export interface CalendarViewProps {
  shows: ShowData[];
  allShows: ShowData[];
  calView: CalView;
  calMonth: number;
  calYear: number;
  setCalView: (next: CalView) => void;
  setCalMonth: (next: number) => void;
  setCalYear: React.Dispatch<React.SetStateAction<number>>;
}

const DOWS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY = 86_400_000;

function toneClass(kind: ShowData["kind"]): string {
  return `dbk-tone--${kind}`;
}

function isMultiDay(s: ShowData): boolean {
  return Boolean(s.date && s.endDate && s.endDate > s.date);
}

function dayKey(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Shows (single-day and multi-day) that fall on a calendar day. */
function showsOnDay(shows: ShowData[], key: string): ShowData[] {
  return shows.filter((s) => {
    if (!s.date) return false;
    const start = s.date.slice(0, 10);
    const end = isMultiDay(s) ? s.endDate!.slice(0, 10) : start;
    return start <= key && key <= end;
  });
}

interface Segment {
  id: string;
  kind: ShowData["kind"];
  state: ShowData["state"];
  week: number;
  startCol: number;
  endCol: number;
  continuesLeft: boolean;
  continuesRight: boolean;
  label: string;
}

/** Multi-day shows overlapping a month, split into per-week bars. */
function spanSegments(shows: ShowData[], year: number, month: number): Segment[] {
  const monthStart = new Date(year, month, 1).getTime();
  const monthEnd = new Date(year, month + 1, 0).getTime();
  const firstDow = getFirstDayOfWeek(year, month);
  const out: Segment[] = [];
  for (const show of shows) {
    if (!isMultiDay(show)) continue;
    const startMs = new Date(show.date + "T00:00:00").getTime();
    const endMs = new Date(show.endDate + "T00:00:00").getTime();
    if (endMs < monthStart || startMs > monthEnd) continue;
    let cursor = Math.max(startMs, monthStart);
    const clippedEnd = Math.min(endMs, monthEnd);
    while (cursor <= clippedEnd) {
      const c = new Date(cursor);
      const dow = c.getDay();
      const segmentEnd = Math.min(cursor + (6 - dow) * DAY, clippedEnd);
      out.push({
        id: show.id,
        kind: show.kind,
        state: show.state,
        week: Math.floor((firstDow + c.getDate() - 1) / 7),
        startCol: dow,
        endCol: dow + Math.round((segmentEnd - cursor) / DAY),
        continuesLeft: cursor > startMs,
        continuesRight: segmentEnd < endMs,
        label: getHeadliner(show),
      });
      // Step by calendar day so DST shifts don't skip a day.
      const next = new Date(segmentEnd);
      next.setDate(next.getDate() + 1);
      cursor = next.getTime();
    }
  }
  return out;
}

function weeksOf(year: number, month: number): (number | null)[][] {
  const cells: (number | null)[] = [];
  for (let i = 0; i < getFirstDayOfWeek(year, month); i++) cells.push(null);
  for (let d = 1; d <= getDaysInMonth(year, month); d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

function SideItem({ show }: { show: ShowData }) {
  const state =
    show.state === "ticketed" ? "Ticketed" : show.state === "watching" ? "Watching" : "Past";
  return (
    <Link href={`/shows/${show.id}`} className="sl-cal__item">
      <DateTile date={show.date} kind={show.kind} size="sm" />
      <span className="sl-cal__item-text">
        <span className="sl-cal__item-name">{getHeadliner(show)}</span>
        <span className="sl-cal__item-meta">{show.venue.name}</span>
      </span>
      <span className={`sl-cal__item-state sl-cal__item-state--${show.state}`}>{state}</span>
    </Link>
  );
}

export function CalendarView({
  shows,
  allShows,
  calView,
  calMonth,
  calYear,
  setCalView,
  setCalMonth,
  setCalYear,
}: CalendarViewProps) {
  const widthClass = useWidthClass();
  const compact = widthClass === "compact";
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const today = new Date();

  // Bounds run from the earliest to the latest show year, always
  // including this year so Today is reachable. Date-TBD rows have no date.
  const boundsSource = allShows.length > 0 ? allShows : shows;
  const showYears = boundsSource
    .filter((s) => s.date)
    .map((s) => new Date(s.date + "T00:00:00").getFullYear());
  const minYear = Math.min(today.getFullYear(), ...showYears);
  const maxYear = Math.max(today.getFullYear(), ...showYears);

  const atMin = calYear === minYear && calMonth === 0;
  const atMax = calYear === maxYear && calMonth === 11;

  const goToday = () => {
    setSelectedDay(null);
    setCalMonth(today.getMonth());
    setCalYear(today.getFullYear());
  };

  const stepMonth = (dir: number) => {
    setSelectedDay(null);
    const m = calMonth + dir;
    if (m < 0) {
      if (calYear <= minYear) return;
      setCalMonth(11);
      setCalYear((y) => y - 1);
    } else if (m > 11) {
      if (calYear >= maxYear) return;
      setCalMonth(0);
      setCalYear((y) => y + 1);
    } else {
      setCalMonth(m);
    }
  };

  const rangeToggle = (
    <div className="sl-seg" role="group" aria-label="Calendar range">
      {(["month", "year"] as CalView[]).map((v) => (
        <button
          key={v}
          type="button"
          className="sl-seg__btn"
          aria-pressed={calView === v}
          data-testid={`cal-view-${v}`}
          onClick={() => setCalView(v)}
        >
          {v === "month" ? "Month" : "Year"}
        </button>
      ))}
    </div>
  );

  if (calView === "year") {
    return (
      <YearView
        shows={shows}
        today={today}
        calYear={calYear}
        setCalYear={setCalYear}
        onPickMonth={(month) => {
          setSelectedDay(null);
          setCalMonth(month);
          setCalView("month");
        }}
        rangeToggle={rangeToggle}
        atMinYear={calYear === minYear}
        atMaxYear={calYear === maxYear}
      />
    );
  }

  const weeks = weeksOf(calYear, calMonth);
  const segments = spanSegments(shows, calYear, calMonth);
  const monthStart = new Date(calYear, calMonth, 1).getTime();
  const monthEnd = new Date(calYear, calMonth + 1, 0).getTime();

  // Counts for the month: each show once, multi-day runs included.
  let pastInMonth = 0;
  let upInMonth = 0;
  let watchInMonth = 0;
  for (const s of shows) {
    if (!s.date) continue;
    const startMs = new Date(s.date + "T00:00:00").getTime();
    const endMs = isMultiDay(s) ? new Date(s.endDate + "T00:00:00").getTime() : startMs;
    if (endMs < monthStart || startMs > monthEnd) continue;
    if (s.state === "past") pastInMonth++;
    else if (s.state === "ticketed") upInMonth++;
    else if (s.state === "watching") watchInMonth++;
  }

  const isToday = (d: number | null) =>
    d !== null &&
    calYear === today.getFullYear() &&
    calMonth === today.getMonth() &&
    d === today.getDate();

  const nextMonth = calMonth === 11 ? 0 : calMonth + 1;
  const railShows = shows
    .filter((s) => {
      if (!s.date) return false;
      const d = new Date(s.date + "T00:00:00");
      const m = d.getMonth();
      const y = d.getFullYear();
      return (
        (y === calYear && m === calMonth) ||
        (y === calYear && m === calMonth + 1) ||
        (calMonth === 11 && y === calYear + 1 && m === 0)
      );
    })
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  const nextMonthEmpty = !railShows.some(
    (s) => new Date(s.date + "T00:00:00").getMonth() === nextMonth,
  );

  const selectedShows =
    compact && selectedDay !== null
      ? showsOnDay(shows, dayKey(calYear, calMonth, selectedDay))
      : null;

  const bar = (
    <div className="sl-cal__bar">
      <button
        type="button"
        className="sl-iconbtn"
        onClick={() => stepMonth(-1)}
        disabled={atMin}
        aria-label="Previous month"
        data-testid="cal-prev"
      >
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <button type="button" className="dbk-chip" onClick={goToday}>
        Today
      </button>
      <button
        type="button"
        className="sl-iconbtn"
        onClick={() => stepMonth(1)}
        disabled={atMax}
        aria-label="Next month"
        data-testid="cal-next"
      >
        <ChevronRight size={20} aria-hidden="true" />
      </button>
      <h2 className="sl-cal__title" aria-live="polite">
        {MONTH_NAMES[calMonth]} {calYear}
        <span className="sl-cal__tally">
          {pastInMonth} past · {upInMonth} upcoming · {watchInMonth} watching
        </span>
      </h2>
      {rangeToggle}
    </div>
  );

  const grid = compact ? (
    <div className="sl-cal__compact" role="group" aria-label={`${MONTH_NAMES[calMonth]} ${calYear}`}>
      {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
        <span key={i} className="sl-cal__dowc" aria-hidden="true">
          {d}
        </span>
      ))}
      {weeks.flat().map((d, i) => {
        if (d === null) return <span key={i} className="sl-cal__dayc sl-cal__dayc--out" />;
        const evs = showsOnDay(shows, dayKey(calYear, calMonth, d));
        const cls = `sl-cal__dayc${isToday(d) ? " sl-cal__dayc--today" : ""}`;
        if (evs.length === 0) {
          return (
            <span key={i} className={cls}>
              {d}
            </span>
          );
        }
        return (
          <button
            key={i}
            type="button"
            className={cls}
            aria-pressed={selectedDay === d}
            aria-label={`${MONTH_NAMES[calMonth]} ${d}, ${evs.length} show${evs.length === 1 ? "" : "s"}`}
            onClick={() => setSelectedDay(selectedDay === d ? null : d)}
          >
            {d}
            <span className="sl-cal__dots" aria-hidden="true">
              {evs.slice(0, 3).map((s) => (
                <span key={s.id} className={`sl-cal__dot ${toneClass(s.kind)}`} />
              ))}
            </span>
          </button>
        );
      })}
    </div>
  ) : (
    <div className="sl-cal__grid-wrap">
      <div className="sl-cal__dows" aria-hidden="true">
        {DOWS.map((d) => (
          <div key={d} className="sl-cal__dow">
            {d}
          </div>
        ))}
      </div>
      <div className="sl-cal__weeks">
        {weeks.map((row, weekIdx) => {
          const weekSegs = segments.filter((s) => s.week === weekIdx);
          return (
            <div key={weekIdx} className="sl-cal__week">
              {row.map((d, c) => {
                if (d === null) {
                  return <div key={c} className="sl-cal__day sl-cal__day--out" />;
                }
                const evs = showsOnDay(shows, dayKey(calYear, calMonth, d)).filter(
                  (s) => !isMultiDay(s),
                );
                return (
                  <div
                    key={c}
                    className={`sl-cal__day${isToday(d) ? " sl-cal__day--today" : ""}`}
                  >
                    <span>{d}</span>
                    {weekSegs.length > 0 && (
                      <span
                        className="sl-cal__spacer"
                        style={{ height: weekSegs.length * 26 }}
                        aria-hidden="true"
                      />
                    )}
                    {evs.map((s) => (
                      <Link
                        key={s.id}
                        href={`/shows/${s.id}`}
                        className={`sl-cal__ev ${toneClass(s.kind)}${s.state === "watching" ? " sl-cal__ev--watching" : ""}`}
                      >
                        {getHeadliner(s)}
                      </Link>
                    ))}
                  </div>
                );
              })}
              {weekSegs.map((seg, idx) => {
                const style: CSSProperties = {
                  left: `calc(${(seg.startCol * 100) / 7}% + ${seg.continuesLeft ? 0 : 6}px)`,
                  width: `calc(${((seg.endCol - seg.startCol + 1) * 100) / 7}% - ${(seg.continuesLeft ? 0 : 6) + (seg.continuesRight ? 0 : 12)}px)`,
                  top: 30 + idx * 26,
                };
                return (
                  <Link
                    key={`${seg.id}-${idx}`}
                    href={`/shows/${seg.id}`}
                    title={seg.label}
                    aria-label={seg.continuesLeft ? `${seg.label}, continued` : seg.label}
                    style={style}
                    className={`sl-cal__ev sl-cal__span ${toneClass(seg.kind)}${seg.state === "watching" ? " sl-cal__ev--watching" : ""}${seg.continuesLeft ? " sl-cal__span--cl" : ""}${seg.continuesRight ? " sl-cal__span--cr" : ""}`}
                  >
                    {seg.continuesLeft ? "" : seg.label}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );

  const side = selectedShows ? (
    <aside className="sl-cal__side dbk-card" aria-live="polite">
      <h3 className="sl-cal__side-title">
        {DOWS[new Date(calYear, calMonth, selectedDay!).getDay()]}, {MONTH_NAMES[calMonth]} {selectedDay}
      </h3>
      {selectedShows.map((s) => (
        <SideItem key={s.id} show={s} />
      ))}
    </aside>
  ) : (
    <aside className="sl-cal__side dbk-card">
      <h3 className="sl-cal__side-title">This month and next</h3>
      {railShows.map((s) => (
        <SideItem key={s.id} show={s} />
      ))}
      {railShows.length === 0 ? (
        <p className="sl-cal__empty">No shows this month or next.</p>
      ) : (
        nextMonthEmpty && (
          <p className="sl-cal__empty">Nothing in {MONTH_NAMES[nextMonth]} yet.</p>
        )
      )}
    </aside>
  );

  return (
    <div className="sl-cal">
      {bar}
      <div className="sl-cal__body">
        {grid}
        {side}
      </div>
    </div>
  );
}

interface YearViewProps {
  shows: ShowData[];
  today: Date;
  calYear: number;
  setCalYear: React.Dispatch<React.SetStateAction<number>>;
  onPickMonth: (month: number) => void;
  rangeToggle: React.ReactNode;
  atMinYear: boolean;
  atMaxYear: boolean;
}

function YearView({
  shows,
  today,
  calYear,
  setCalYear,
  onPickMonth,
  rangeToggle,
  atMinYear,
  atMaxYear,
}: YearViewProps) {
  // Single-day shows get a dot; multi-day runs draw a bar instead.
  const dotDays = new Set<string>();
  for (const s of shows) {
    if (s.date && !isMultiDay(s)) dotDays.add(s.date.slice(0, 10));
  }

  function miniMonth(month: number) {
    const weeks = weeksOf(calYear, month);
    const segs = spanSegments(shows, calYear, month);
    const isThisMonth = calYear === today.getFullYear() && month === today.getMonth();
    const count = shows.filter((s) => {
      if (!s.date) return false;
      const d = new Date(s.date + "T00:00:00");
      return d.getFullYear() === calYear && d.getMonth() === month;
    }).length;
    return (
      <button
        key={month}
        type="button"
        data-testid={`year-mini-grid-${month}`}
        className={`sl-mini${isThisMonth ? " sl-mini--now" : ""}`}
        aria-label={`${MONTH_NAMES[month]} ${calYear}, ${count} show${count === 1 ? "" : "s"}`}
        onClick={() => onPickMonth(month)}
      >
        <span className="sl-mini__name">
          {MONTH_NAMES[month]!.slice(0, 3)}
          {count > 0 && <span className="sl-mini__count">{count}</span>}
        </span>
        {weeks.map((row, weekIdx) => (
          <span key={weekIdx} className="sl-mini__week">
            {row.map((d, ci) => {
              const today_ =
                d !== null &&
                calYear === today.getFullYear() &&
                month === today.getMonth() &&
                d === today.getDate();
              return (
                <span
                  key={ci}
                  className={`sl-mini__cell${d !== null ? " sl-mini__cell--day" : ""}${today_ ? " sl-mini__cell--today" : ""}`}
                >
                  {d !== null && dotDays.has(dayKey(calYear, month, d)) && (
                    <span className="sl-mini__dot" />
                  )}
                </span>
              );
            })}
            {segs
              .filter((s) => s.week === weekIdx)
              .map((seg, idx) => (
                <span
                  key={`${seg.id}-${idx}`}
                  className={`sl-mini__bar ${toneClass(seg.kind)}`}
                  style={{
                    left: `${(seg.startCol * 100) / 7}%`,
                    width: `${((seg.endCol - seg.startCol + 1) * 100) / 7}%`,
                    bottom: idx * 4,
                  }}
                />
              ))}
          </span>
        ))}
      </button>
    );
  }

  return (
    <div className="sl-cal">
      <div className="sl-cal__bar">
        <button
          type="button"
          className="dbk-chip"
          onClick={() => {
            if (!atMinYear) setCalYear((y) => y - 1);
          }}
          disabled={atMinYear}
          data-testid="cal-year-prev"
          aria-label={`Previous year, ${calYear - 1}`}
        >
          <ChevronLeft size={18} aria-hidden="true" /> {calYear - 1}
        </button>
        <button
          type="button"
          className="dbk-chip"
          onClick={() => {
            if (!atMaxYear) setCalYear((y) => y + 1);
          }}
          disabled={atMaxYear}
          data-testid="cal-year-next"
          aria-label={`Next year, ${calYear + 1}`}
        >
          {calYear + 1} <ChevronRight size={18} aria-hidden="true" />
        </button>
        <h2 className="sl-cal__title">{calYear}</h2>
        {rangeToggle}
      </div>
      <div className="sl-year" data-testid="year-view-grid">
        {Array.from({ length: 12 }, (_, m) => miniMonth(m))}
      </div>
    </div>
  );
}
