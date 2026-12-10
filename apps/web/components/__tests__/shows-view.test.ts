import { test } from "node:test";
import assert from "node:assert/strict";
import { parseShowsView } from "../shows-list/helpers";

test("parseShowsView accepts the two /shows segments", () => {
  assert.equal(parseShowsView("upcoming"), "upcoming");
  assert.equal(parseShowsView("past"), "past");
});

test("parseShowsView takes the first value of a repeated param", () => {
  assert.equal(parseShowsView(["past", "upcoming"]), "past");
});

test("parseShowsView rejects anything else so the route can fall back", () => {
  assert.equal(parseShowsView(undefined), null);
  assert.equal(parseShowsView(""), null);
  assert.equal(parseShowsView("logbook"), null);
  assert.equal(parseShowsView("calendar"), null);
});
