import { test } from "node:test";
import assert from "node:assert/strict";
import {
  daysUntil,
  groupByMonth,
  relativeWhen,
  spanLabel,
  type ShowData,
} from "../shows-list/helpers";
import { computeStats, formatSpent, timeframeLabelFor } from "../shows-list/stats";

const TODAY = new Date(2026, 11, 10, 15, 30); // Dec 10 2026, afternoon

test("daysUntil counts whole calendar days either side of today", () => {
  assert.equal(daysUntil("2026-12-10", TODAY), 0);
  assert.equal(daysUntil("2026-12-11", TODAY), 1);
  assert.equal(daysUntil("2026-12-01", TODAY), -9);
  assert.equal(daysUntil("2026-12-11T20:00:00", TODAY), 1);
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

test("computeStats totals, tops and superlatives", () => {
  const castro = { id: "v2", name: "The Castro Theatre", city: "San Francisco" };
  const shows = [
    show({ id: "1", date: "2026-07-11", pricePaid: "25" }),
    show({ id: "2", date: "2026-07-24", pricePaid: "148", venue: castro, kind: "theatre" }),
    show({ id: "3", date: "2026-08-16", venue: castro, state: "ticketed" }),
    show({ id: "4", date: "2019-05-01", pricePaid: "40" }),
    show({ id: "5", date: null as unknown as string, state: "watching" }),
  ];
  const all = computeStats(shows, "all", TODAY);
  assert.equal(all.timeframeLabel, "All time");
  assert.equal(all.total, 5);
  assert.equal(all.totalSpent, 213);
  assert.equal(all.uniqueVenues, 2);
  assert.equal(all.topVenues[0]?.name, "Fox Theater");
  assert.equal(all.topVenues[0]?.count, 3);
  assert.equal(all.topArtists[0]?.name, "Sylvan Esso");
  assert.equal(all.topArtists[0]?.id, "p1");
  assert.equal(all.kindMix[0]?.kind, "concert");
  assert.equal(all.rhythm[6]?.attended, 2);
  assert.equal(all.rhythm[7]?.ticketed, 1);
  assert.equal(all.ytdShows, 3);
  assert.equal(all.pace, 3);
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
  assert.equal(year.total, 3);
  assert.equal(year.timeframeLabel, "2026");
  const five = computeStats(shows, "5years", TODAY);
  assert.equal(five.total, 3);
  assert.equal(five.timeframeLabel, "2022–2026");

  const empty = computeStats([], "year", TODAY);
  assert.equal(empty.avgPerShow, 0);
  assert.equal(empty.superlatives[0]?.value, "--");
  assert.equal(empty.superlatives[2]?.detail, "");
});

test("timeframeLabelFor and formatSpent", () => {
  assert.equal(timeframeLabelFor("5years", 2026), "2022–2026");
  assert.equal(formatSpent(0, false), "$0");
  assert.equal(formatSpent(6754.58, false), "$6,755");
  assert.equal(formatSpent(12345, true), "$12.3k");
  assert.equal(formatSpent(12345, false), "$12,345");
});
