import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PerformerSetlist } from "@showbook/shared";
import type { PerformerData } from "@/app/(app)/add/types";
import { lineupToSave, mergeAutoSetlist } from "../add-lineup";

const support = (name: string): PerformerData => ({ name, role: "support", sortOrder: 1 });

describe("lineupToSave", () => {
  it("adds a festival's headliner to the lineup, first", () => {
    const lineup = lineupToSave({
      kind: "festival",
      headliner: { name: " Radiohead ", tmAttractionId: "tm-1" },
      performers: [support("Mitski")],
      titles: ["Big Weekend"],
    });
    assert.deepEqual(lineup, [
      { name: "Radiohead", tmAttractionId: "tm-1", role: "headliner", sortOrder: 0 },
      support("Mitski"),
    ]);
  });

  it("saves a play's lead as cast", () => {
    const [lead] = lineupToSave({
      kind: "theatre",
      headliner: { name: "Audra McDonald" },
      performers: [],
      titles: ["Gypsy"],
    });
    assert.equal(lead?.role, "cast");
  });

  it("doesn't add the show's own title or someone already listed", () => {
    const performers = [support("Mitski")];
    const save = (name: string) =>
      lineupToSave({ kind: "festival", headliner: { name }, performers, titles: ["Big Weekend", null] });
    assert.deepEqual(save("big weekend"), performers);
    assert.deepEqual(save("MITSKI"), performers);
    assert.deepEqual(save("  "), performers);
  });

  it("leaves concerts alone: their headliner is saved on its own", () => {
    const performers = [support("Mitski")];
    for (const kind of ["concert", "comedy"] as const) {
      assert.deepEqual(
        lineupToSave({ kind, headliner: { name: "Radiohead" }, performers, titles: [] }),
        performers,
      );
    }
  });
});

describe("mergeAutoSetlist", () => {
  const setlist = (...titles: string[]): PerformerSetlist => ({
    sections: [{ kind: "set", songs: titles.map((title) => ({ title })) }],
  });
  const fetched = setlist("Creep");

  it("fills an empty form", () => {
    assert.deepEqual(mergeAutoSetlist({}, "Radiohead", fetched, undefined), { Radiohead: fetched });
    assert.deepEqual(mergeAutoSetlist({ Radiohead: setlist() }, "Radiohead", fetched, undefined), {
      Radiohead: fetched,
    });
  });

  it("keeps a setlist the user has", () => {
    const own = { Radiohead: setlist("No Surprises") };
    assert.equal(mergeAutoSetlist(own, "Radiohead", fetched, undefined), own);
  });

  it("replaces the last one it filled in, but not once it is edited", () => {
    const auto = setlist("Karma Police");
    assert.deepEqual(mergeAutoSetlist({ Radiohead: auto }, "Radiohead", fetched, auto), {
      Radiohead: fetched,
    });
    const edited = { Radiohead: setlist("Karma Police", "Just") };
    assert.equal(mergeAutoSetlist(edited, "Radiohead", fetched, auto), edited);
  });
});
