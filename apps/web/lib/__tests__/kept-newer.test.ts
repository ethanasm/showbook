import { strict as assert } from "node:assert";
import { test } from "node:test";
import { keptNewerMessage } from "../kept-newer";

test("names what was kept from the other device", () => {
  assert.equal(keptNewerMessage(["notes"]), "Saved. We kept the newer note from your other device.");
  assert.equal(
    keptNewerMessage(["seat", "ticketCount", "date"]),
    "Saved. We kept the newer seat, number of tickets, and date from your other device.",
  );
});
