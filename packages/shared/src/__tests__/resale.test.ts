import { test } from "node:test";
import assert from "node:assert/strict";
import { resaleSearches } from "../utils/resale";

test("resaleSearches: four marketplaces, with only the title in each link", () => {
  const found = resaleSearches(" Hall & Oates? #1 ");
  assert.deepEqual(found.map((m) => m.name), ["StubHub", "TickPick", "SeatGeek", "Vivid Seats"]);
  for (const { url } of found) {
    const { protocol, search, hash } = new URL(url);
    assert.equal(protocol, "https:");
    assert.equal(hash, "");
    assert.deepEqual([...new URLSearchParams(search).values()], ["Hall & Oates? #1"]);
  }
});

test("resaleSearches: nothing to search for, no links", () => {
  assert.deepEqual(resaleSearches("  "), []);
});
