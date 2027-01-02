import { strict as assert } from "node:assert";
import { test } from "node:test";
import { keptNewerMessage } from "../kept-newer";

test("names what was kept instead", () => {
  assert.equal(keptNewerMessage(["notes"]), "Saved. We kept the newer note already on this show.");
  assert.equal(
    keptNewerMessage(["seat", "ticketCount", "date"]),
    "Saved. We kept the newer seat, number of tickets, and date already on this show.",
  );
});
