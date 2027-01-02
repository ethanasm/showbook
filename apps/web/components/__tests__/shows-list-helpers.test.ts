import { test } from "node:test";
import assert from "node:assert/strict";
import {
  daysUntil,
  effectiveShows,
  groupByMonth,
  logbookYearButtons,
  relativeWhen,
  shortDate,
  spanLabel,
  weekSpans,
  type ShowData,
} from "../shows-list/helpers";
import { computeStats, formatSpent, timeframeLabelFor } from "../shows-list/stats";

const TODAY = new Date(2026, 11, 10, 15, 30); // Dec 10 2026, afternoon

test("daysUntil counts whole calendar days either side of today", () => {
  assert.equal(daysUntil("2026-12-10", TODAY), 0);
  assert.equal(daysUntil("2026-12-11", TODAY), 1);
  assert.equal(daysUntil("2026-12-01", TODAY), -9);
  assert.equal(daysUntil("2026-12-11T20:00:00", TODAY), 1);
  // A UTC timestamp keeps its calendar day in every time zone.
  assert.equal(daysUntil("2026-12-11T03:00:00Z", TODAY), 1);
});

test("relativeWhen reads like the mockups", () => {
  assert.equal(relativeWhen(null, TODAY), null);
  assert.equal(relativeWhen("2026-12-10", TODAY), "today");
  assert.equal(relativeWhen("2026-12-11", TODAY), "tomorrow");
  assert.equal(relativeWhen("2026-12-09", TODAY), "yesterday");
  assert.equal(relativeWhen("2027-01-24", TODAY), "in 45 days");
  assert.equal(relativeWhen("2027-06-10", TODAY), "in 6 months");
  assert.equal(relativeWhen("2028-12-10", TODAY), "in 2 years");
  assert.equal(relativeWhen("2027-12-10", TODAY), "in 1 year");
  // 345–364 days read as a year, never "in 12 months".
  assert.equal(relativeWhen("2027-11-25", TODAY), "in 1 year");
  assert.equal(relativeWhen("2025-12-25", TODAY), "1 year ago");
  assert.equal(relativeWhen("2026-12-05", TODAY), "5 days ago");
  assert.equal(relativeWhen("2026-10-29", TODAY), "6 weeks ago");
  assert.equal(relativeWhen("2026-08-16", TODAY), "4 months ago");
  assert.equal(relativeWhen("2025-12-01", TODAY), "1 year ago");
  assert.equal(relativeWhen("2023-12-01", TODAY), "3 years ago");
});

test("spanLabel describes multi-day shows only", () => {
  assert.equal(spanLabel("2026-08-07", "2026-08-09"), "3 days to Aug 9");
  assert.equal(spanLabel("2026-08-07", null), null);
  assert.equal(spanLabel("2026-08-07", "2026-08-07"), null);
  assert.equal(spanLabel(null, "2026-08-07"), null);
});

test("shortDate is a fixed, today-independent label", () => {
  assert.equal(shortDate("2025-02-14"), "Feb 14, 2025");
  assert.equal(shortDate("2025-02-14T23:00:00Z"), "Feb 14, 2025");
});

test("weekSpans splits a run into per-week slices of the month grid", () => {
  // Aug 2026 starts on a Saturday. A run Aug 7-9 (Fri-Sun) crosses a week.
  assert.deepEqual(weekSpans("2026-08-07", "2026-08-09", 2026, 7), [
    { week: 1, startCol: 5, endCol: 6, continuesLeft: false, continuesRight: true },
    { week: 2, startCol: 0, endCol: 0, continuesLeft: true, continuesRight: false },
  ]);
  // Clipped at both month edges.
  assert.deepEqual(weekSpans("2026-07-30", "2026-08-02", 2026, 7), [
    { week: 0, startCol: 6, endCol: 6, continuesLeft: true, continuesRight: true },
    { week: 1, startCol: 0, endCol: 0, continuesLeft: true, continuesRight: false },
  ]);
  assert.deepEqual(weekSpans("2026-07-01", "2026-07-03", 2026, 7), []);
  assert.deepEqual(weekSpans("2026-08-09", "2026-08-07", 2026, 7), []);
});

test("weekSpans is unaffected by DST changes", () => {
  // US fall back is Sun Nov 1 2026; Nov 2026 starts on a Sunday.
  // Oct 30 - Nov 10: Nov 1-7 (week 0, full), Nov 8-10 (week 1, cols 0-2).
  assert.deepEqual(weekSpans("2026-10-30", "2026-11-10", 2026, 10), [
    { week: 0, startCol: 0, endCol: 6, continuesLeft: true, continuesRight: true },
    { week: 1, startCol: 0, endCol: 2, continuesLeft: true, continuesRight: false },
  ]);
  // US spring forward is Sun Mar 8 2026; Mar 2026 starts on a Sunday.
  // Mar 6-15: Fri-Sat (week 0), Sun 8 - Sat 14 (week 1), Sun 15 (week 2).
  assert.deepEqual(weekSpans("2026-03-06", "2026-03-15", 2026, 2), [
    { week: 0, startCol: 5, endCol: 6, continuesLeft: false, continuesRight: true },
    { week: 1, startCol: 0, endCol: 6, continuesLeft: true, continuesRight: true },
    { week: 2, startCol: 0, endCol: 0, continuesLeft: true, continuesRight: false },
  ]);
});

test("groupByMonth keeps order and splits on month changes", () => {
  const groups = groupByMonth([
    { id: "a", date: "2027-01-24" },
    { id: "b", date: "2027-02-07" },
    { id: "c", date: "2027-02-25" },
    { id: "d", date: null },
  ]);
  assert.deepEqual(
    groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)]),
    [
      ["2027-01", "January 2027", ["a"]],
      ["2027-02", "February 2027", ["b", "c"]],
      ["tbd", "No date yet", ["d"]],
    ],
  );
  assert.deepEqual(groupByMonth([]), []);
});

function show(over: Partial<ShowData> & { id: string; date: string }): ShowData {
  return {
    kind: "concert",
    state: "past",
    endDate: null,
    seat: null,
    pricePaid: null,
    ticketCount: 1,
    tourName: null,
    productionName: null,
    setlist: null,
    photos: null,
    ticketUrl: null,
    venue: { id: "v1", name: "Fox Theater", city: "Oakland" },
    showPerformers: [
      {
        role: "headliner",
        characterName: null,
        sortOrder: 0,
        performer: { id: "p1", name: "Sylvan Esso", imageUrl: null },
      },
    ],
    ...over,
  } as ShowData;
}

test("computeStats leaves out a missed or sold show, and keeps what it cost", () => {
  const missed = { ...show({ id: "1", date: "2026-07-11", pricePaid: "25" }), attendance: "missed" as const };
  const stats = computeStats([missed, show({ id: "2", date: "2026-07-24", pricePaid: "40" })], "all", TODAY);
  assert.deepEqual([stats.total, stats.totalSpent, stats.topVenues[0]?.count, stats.rhythm[6]?.attended], [1, 65, 1, 1]);
});

test("computeStats totals, tops and superlatives", () => {
  const castro = { id: "v2", name: "The Castro Theatre", city: "San Francisco" };
  const shows = [
    show({ id: "1", date: "2026-07-11", pricePaid: "25" }),
    show({ id: "2", date: "2026-07-24", pricePaid: "148", venue: castro, kind: "theatre" }),
    show({ id: "3", date: "2026-08-16", venue: castro, state: "ticketed", pricePaid: "90" }),
    show({ id: "4", date: "2019-05-01", pricePaid: "40" }),
    show({ id: "5", date: null as unknown as string, state: "watching" }),
  ];
  const all = computeStats(shows, "all", TODAY);
  assert.equal(all.timeframeLabel, "All time");
  // Neither the ticket nor the watched show has happened yet.
  assert.equal(all.total, 3);
  assert.equal(all.totalSpent, 213);
  assert.equal(all.uniqueVenues, 2);
  assert.equal(all.topVenues[0]?.name, "Fox Theater");
  assert.equal(all.topVenues[0]?.count, 2);
  assert.equal(all.topArtists[0]?.name, "Sylvan Esso");
  assert.equal(all.topArtists[0]?.id, "p1");
  assert.equal(all.kindMix[0]?.kind, "concert");
  assert.equal(all.rhythm[6]?.attended, 2);
  assert.equal(all.rhythm[7]?.ticketed, 1);
  assert.equal(all.rhythm[7]?.attended, 0);
  assert.equal(all.ytdShows, 2);
  assert.equal(all.pace, 2);
  assert.equal(all.newArtistsThisYear, 0);

  const [priciest, cheapest, best, spent] = all.superlatives;
  assert.equal(priciest?.value, "$148");
  assert.match(priciest?.detail ?? "", /Jul 24/);
  assert.equal(cheapest?.value, "$25");
  assert.equal(best?.value, "July");
  assert.equal(best?.detail, "2 shows");
  assert.equal(spent?.label, "2026 spent");
  assert.equal(spent?.value, "$173");

  const year = computeStats(shows, "year", TODAY);
  assert.equal(year.total, 2);
  assert.equal(year.totalSpent, 173);
  assert.equal(year.timeframeLabel, "2026");
  const five = computeStats(shows, "5years", TODAY);
  assert.equal(five.total, 2);
  assert.equal(five.timeframeLabel, "2022–2026");

  // An artist first seen before this timeframe is not "new" this year.
  const returning = [
    show({ id: "a", date: "2019-05-01" }),
    show({ id: "b", date: "2026-03-01" }),
    show({
      id: "c",
      date: "2026-04-01",
      showPerformers: [
        {
          role: "headliner",
          characterName: null,
          sortOrder: 0,
          performer: { id: "p2", name: "Wolf Parade", imageUrl: null },
        },
      ],
    } as Partial<ShowData> & { id: string; date: string }),
  ];
  for (const tf of ["all", "year", "5years"] as const) {
    assert.equal(computeStats(returning, tf, TODAY).newArtistsThisYear, 1, tf);
  }

  const empty = computeStats([], "year", TODAY);
  assert.equal(empty.avgPerShow, 0);
  assert.equal(empty.superlatives[0]?.value, "--");
  assert.equal(empty.superlatives[2]?.detail, "");
});

test("computeStats counts no ticket for a later year in any timeframe", () => {
  const chase = { id: "v-chase", name: "Chase Center", city: "San Francisco" };
  const levis = { id: "v-levis", name: "Levi's Stadium", city: "Santa Clara" };
  const dec30 = new Date(2026, 11, 30, 21, 30);
  const shows = [
    show({
      id: "past-2023",
      date: "2023-07-28",
      pricePaid: "0",
      venue: levis,
      showPerformers: [
        {
          role: "headliner",
          characterName: null,
          sortOrder: 0,
          performer: { id: "p-ts", name: "Taylor Swift", imageUrl: null },
        },
      ],
    }),
    show({
      id: "future-2027",
      date: "2027-08-15",
      state: "ticketed",
      pricePaid: "240",
      venue: chase,
      showPerformers: [
        {
          role: "headliner",
          characterName: null,
          sortOrder: 0,
          performer: { id: "p-cp", name: "Coldplay", imageUrl: null },
        },
      ],
    }),
  ];

  const thisYear = computeStats(shows, "year", dec30);
  assert.equal(thisYear.total, 0);
  assert.equal(thisYear.totalSpent, 0);

  const last5 = computeStats(shows, "5years", dec30);
  assert.equal(last5.timeframeLabel, "2022–2026");
  assert.equal(last5.total, 1);
  assert.equal(last5.totalSpent, 0);
  assert.equal(last5.uniqueVenues, 1);
  assert.equal(last5.uniqueArtists, 1);
  assert.equal(last5.rotationVenues, 0);
  assert.deepEqual(
    last5.topVenues.map((v) => v.name),
    ["Levi's Stadium"],
  );
  assert.deepEqual(
    last5.topArtists.map((a) => a.name),
    ["Taylor Swift"],
  );

  const allTime = computeStats(shows, "all", dec30);
  assert.equal(allTime.total, 1);
  assert.equal(allTime.totalSpent, 0);
  assert.equal(allTime.rotationVenues, 0);
});

test("computeStats in January counts no ticket for a later month as attended", () => {
  const ahead = ["2027-01-20", "2027-03-02"].map((date, i) => show({ id: `t${i}`, date, state: "ticketed", pricePaid: "50" }));
  const stats = computeStats([...ahead, show({ id: "p", date: "2026-11-01", pricePaid: "30" })], "all", new Date(2027, 0, 2));
  assert.deepEqual([stats.total, stats.totalSpent, stats.ytdShows, stats.pace], [1, 30, 0, 0]);
  assert.deepEqual([stats.rhythm[0], stats.rhythm[2]], [{ attended: 0, ticketed: 1 }, { attended: 0, ticketed: 1 }]);
  assert.deepEqual(stats.superlatives.map((s) => s.value), ["--", "--", "--", "--"]);
});

test("a show from last night is in Stats before the nightly job has moved it", () => {
  const lastNight = show({ id: "1", date: "2026-12-09", state: "ticketed", pricePaid: "50" });
  const numbers = (rows: ShowData[]) => {
    const { total, totalSpent, rhythm } = computeStats(rows, "all", TODAY);
    return [total, totalSpent, rhythm[11]];
  };
  assert.deepEqual(numbers(effectiveShows([lastNight], true, TODAY)), [1, 50, { attended: 1, ticketed: 0 }]);
  // The server's HTML keeps the stored state.
  assert.equal(effectiveShows([lastNight], false, TODAY)[0]?.state, "ticketed");
});

test("computeStats leaves a cancelled ticket out of the months to come", () => {
  const cancelled = { ...show({ id: "1", date: "2026-12-20", state: "ticketed" }), ticketStatus: "cancelled" as const };
  assert.equal(computeStats([cancelled], "all", TODAY).rhythm[11]?.ticketed, 0);
});

test("timeframeLabelFor and formatSpent", () => {
  assert.equal(timeframeLabelFor("5years", 2026), "2022–2026");
  assert.equal(formatSpent(0, false), "$0");
  assert.equal(formatSpent(6754.58, false), "$6,755");
  assert.equal(formatSpent(12345, true), "$12.3k");
  assert.equal(formatSpent(12345, false), "$12,345");
});

test("logbookYearButtons offers only years that have past shows", () => {
  const shows = [
    show({ id: "a", date: "2026-10-12" }),
    show({ id: "b", date: "2025-03-02" }),
    // Upcoming shows must not add a year chip to the logbook: this one
    // put a "2027" chip on the Past list with nothing behind it.
    show({ id: "c", date: "2027-01-30", state: "ticketed" }),
    show({ id: "d", date: "2027-02-14", state: "watching" }),
  ];
  assert.deepEqual(logbookYearButtons(shows, TODAY), ["All time", "2026", "2025"]);
});

test("logbookYearButtons folds years before the last three into older", () => {
  const shows = [
    show({ id: "a", date: "2026-06-01" }),
    show({ id: "b", date: "2024-06-01" }),
    show({ id: "c", date: "2023-06-01" }),
    show({ id: "d", date: "2019-06-01" }),
  ];
  assert.deepEqual(logbookYearButtons(shows, TODAY), ["All time", "2026", "2024", "older"]);
});

test("logbookYearButtons counts a ticketed show whose night has passed", () => {
  // The nightly job hasn't flipped it to past yet, but the logbook
  // already lists it, so its year belongs in the chips.
  const shows = [show({ id: "a", date: "2025-11-01", state: "ticketed" })];
  assert.deepEqual(logbookYearButtons(shows, TODAY), ["All time", "2025"]);
});

test("logbookYearButtons skips date-TBD shows", () => {
  const shows = [
    show({ id: "a", date: "2026-02-01" }),
    show({ id: "b", date: null as unknown as string, state: "watching" }),
  ];
  assert.deepEqual(logbookYearButtons(shows, TODAY), ["All time", "2026"]);
});
