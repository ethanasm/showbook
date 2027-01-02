import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildIcs,
  slugifyForFilename,
  type IcsEvent,
} from "../utils/ical";

function event(overrides: Partial<IcsEvent> = {}): IcsEvent {
  return {
    uid: "evt-1@showbook",
    summary: "Test Concert",
    when: { startDate: "2025-06-15" },
    ...overrides,
  };
}

// ── buildIcs ────────────────────────────────────────────────────────────

test("buildIcs: wraps events in BEGIN/END:VCALENDAR", () => {
  const out = buildIcs([event()]);
  assert.match(out, /^BEGIN:VCALENDAR\r\n/);
  assert.match(out, /\r\nEND:VCALENDAR\r\n$/);
});

test("buildIcs: includes VERSION, PRODID, CALSCALE, METHOD", () => {
  const out = buildIcs([event()]);
  assert.match(out, /VERSION:2\.0/);
  assert.match(out, /PRODID:-\/\/Showbook\/\/Showbook\/\/EN/);
  assert.match(out, /CALSCALE:GREGORIAN/);
  assert.match(out, /METHOD:PUBLISH/);
});

test("buildIcs: emits VEVENT with UID, DTSTART, DTEND, SUMMARY", () => {
  const out = buildIcs([event()]);
  assert.match(out, /BEGIN:VEVENT\r\n/);
  assert.match(out, /UID:evt-1@showbook/);
  // All day: no start time is stored, so none is made up.
  assert.match(out, /DTSTART;VALUE=DATE:20250615\r\n/);
  assert.match(out, /DTEND;VALUE=DATE:20250616\r\n/);
  assert.match(out, /SUMMARY:Test Concert/);
  assert.match(out, /END:VEVENT/);
});

test("buildIcs: a run covers every day, across a month end", () => {
  const out = buildIcs([event({ when: { startDate: "2025-08-29", endDate: "2025-08-31" } })]);
  assert.match(out, /DTSTART;VALUE=DATE:20250829\r\n/);
  assert.match(out, /DTEND;VALUE=DATE:20250901\r\n/);
});

test("buildIcs: an end before the start is ignored", () => {
  const out = buildIcs([event({ when: { startDate: "2025-08-29", endDate: "2025-08-01" } })]);
  assert.match(out, /DTEND;VALUE=DATE:20250830\r\n/);
});

test("buildIcs: an on-sale moment keeps its real time, in UTC", () => {
  const out = buildIcs([
    event({ when: { start: new Date("2025-06-01T17:00:00Z"), end: new Date("2025-06-01T17:30:00Z") } }),
  ]);
  assert.match(out, /DTSTART:20250601T170000Z\r\n/);
  assert.match(out, /DTEND:20250601T173000Z\r\n/);
});

test("buildIcs: includes optional LOCATION when provided", () => {
  const out = buildIcs([event({ location: "Madison Square Garden" })]);
  assert.match(out, /LOCATION:Madison Square Garden/);
});

test("buildIcs: includes optional URL when provided", () => {
  const out = buildIcs([event({ url: "https://example.com/show/1" })]);
  assert.match(out, /URL:https:\/\/example\.com\/show\/1/);
});

test("buildIcs: escapes commas, semicolons, and newlines in text fields", () => {
  const out = buildIcs([
    event({ summary: "Foo, Bar; Baz", description: "line1\nline2" }),
  ]);
  assert.match(out, /SUMMARY:Foo\\, Bar\\; Baz/);
  assert.match(out, /DESCRIPTION:line1\\nline2/);
});

test("buildIcs: escapes backslashes too", () => {
  const out = buildIcs([event({ summary: "back\\slash" })]);
  assert.match(out, /SUMMARY:back\\\\slash/);
});

test("buildIcs: emits multiple events in order", () => {
  const out = buildIcs([
    event({ uid: "a", summary: "First" }),
    event({ uid: "b", summary: "Second" }),
  ]);
  const idxA = out.indexOf("UID:a");
  const idxB = out.indexOf("UID:b");
  assert.ok(idxA > 0 && idxB > idxA);
});

test("buildIcs: emits empty calendar when no events", () => {
  const out = buildIcs([]);
  assert.match(out, /BEGIN:VCALENDAR/);
  assert.match(out, /END:VCALENDAR/);
  assert.equal(out.includes("BEGIN:VEVENT"), false);
});

test("buildIcs: folds long lines past 75 chars", () => {
  const longSummary = "A".repeat(200);
  const out = buildIcs([event({ summary: longSummary })]);
  // Folded continuation lines start with a single space.
  assert.ok(out.includes("\r\n A"), "expected folded continuation");
});

test("buildIcs: folds by octets, never inside a character", () => {
  const summary = "Sigur Rós í Hörpu 🎻 ".repeat(12).trim();
  const out = buildIcs([event({ summary })]);
  for (const line of out.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(out.replaceAll("\r\n ", "").includes(summary));
});

// ── slugifyForFilename ──────────────────────────────────────────────────

test("slugifyForFilename: lowercases, replaces non-alphanum with dashes", () => {
  assert.equal(slugifyForFilename("Hello, World!"), "hello-world");
});

test("slugifyForFilename: trims leading/trailing dashes", () => {
  assert.equal(slugifyForFilename("---foo---"), "foo");
});

test("slugifyForFilename: caps at 60 chars", () => {
  const long = "a".repeat(100);
  assert.equal(slugifyForFilename(long).length, 60);
});

test("slugifyForFilename: returns 'event' for empty input", () => {
  assert.equal(slugifyForFilename(""), "event");
  assert.equal(slugifyForFilename("---"), "event");
});

test("buildIcs: an entry that is read again says which version it is", () => {
  const at = new Date("2027-01-02T03:04:05Z");
  const out = buildIcs([event({ revision: { sequence: 3, changedAt: at, status: "cancelled" } })], { name: "Showbook", refreshHours: 1 });
  assert.match(out, /\r\nSEQUENCE:3\r\n/);
  assert.match(out, /\r\nSTATUS:CANCELLED\r\n/);
  assert.match(out, /\r\nLAST-MODIFIED:20270102T030405Z\r\n/);
  assert.match(out, /\r\nX-WR-CALNAME:Showbook\r\n/);
  assert.doesNotMatch(buildIcs([event()]), /SEQUENCE|X-WR-CALNAME/);
});
