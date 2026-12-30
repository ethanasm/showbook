import { beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { NotesTab } from "../show-tabs/NotesTab";
import { saveNotesOnLeave } from "../../lib/save-notes-on-leave";

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

function setup(onSave: (next: string) => Promise<void> | void) {
  const left: string[] = [];
  const view = render(
    <NotesTab isPast notes="" onSave={onSave} onLeave={(next) => left.push(next)} />,
  );
  const type = (value: string) =>
    fireEvent.change(view.getByTestId("show-notes-textarea"), { target: { value } });
  return { ...view, left, type };
}

describe("NotesTab", () => {
  beforeEach(() => cleanup());

  it("saves what was just typed when the tab is left before the pause is up", async () => {
    const saved: string[] = [];
    const { type, unmount } = setup((next) => void saved.push(next));
    type("Encore was great");
    assert.deepEqual(saved, []);
    unmount();
    await settle();
    assert.deepEqual(saved, ["Encore was great"]);
  });

  it("sends the newest text after a save that is still running", async () => {
    const saved: string[] = [];
    let finishFirst = () => {};
    const { type, unmount } = setup((next) => {
      saved.push(next);
      return saved.length === 1 ? new Promise<void>((r) => (finishFirst = r)) : undefined;
    });
    type("one");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 650)));
    assert.deepEqual(saved, ["one"]);
    type("one two");
    unmount();
    await settle();
    assert.deepEqual(saved, ["one"]);
    finishFirst();
    await settle();
    assert.deepEqual(saved, ["one", "one two"]);
  });

  it("hands unsaved text over when the page closes, and nothing otherwise", async () => {
    const { type, left } = setup(() => {});
    window.dispatchEvent(new window.Event("pagehide"));
    assert.deepEqual(left, []);
    type("Front row");
    window.dispatchEvent(new window.Event("pagehide"));
    assert.deepEqual(left, ["Front row"]);
  });

  it("does the same when a phone only reports the page as hidden, once", () => {
    const { type, left } = setup(() => {});
    type("Front row");
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    try {
      document.dispatchEvent(new window.Event("visibilitychange"));
      window.dispatchEvent(new window.Event("pagehide"));
    } finally {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    }
    assert.deepEqual(left, ["Front row"]);
  });

  it("comes back with text that never got saved, and saves it", async () => {
    const saved: string[] = [];
    const view = render(
      <NotesTab isPast notes="Old" unsaved="New" onSave={(next) => void saved.push(next)} />,
    );
    assert.equal((view.getByTestId("show-notes-textarea") as HTMLTextAreaElement).value, "New");
    await settle();
    assert.deepEqual(saved, ["New"]);
  });

  it("tries again on leaving after a failed save", async () => {
    let calls = 0;
    const { type, unmount } = setup(async () => {
      calls += 1;
      throw new Error("offline");
    });
    type("Note");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 650)));
    assert.equal(calls, 1);
    unmount();
    await settle();
    assert.equal(calls, 2);
  });

  it("keeps typed text when an older copy arrives from the server", () => {
    const { type, rerender, getByTestId } = setup(() => {});
    type("Mine");
    rerender(<NotesTab isPast notes="Older" onSave={() => {}} />);
    assert.equal((getByTestId("show-notes-textarea") as HTMLTextAreaElement).value, "Mine");
  });
});

describe("saveNotesOnLeave", () => {
  it("sends a request that outlives the page", async () => {
    const fetchMock = mock.method(globalThis, "fetch", async () => {
      throw new Error("page gone");
    });
    try {
      saveNotesOnLeave("show-1", "Front row");
      await settle();
      const [url, init] = fetchMock.mock.calls[0]!.arguments as unknown as [string, RequestInit];
      assert.equal(url, "/api/trpc/shows.setNotes");
      assert.equal(init.keepalive, true);
      assert.deepEqual(JSON.parse(String(init.body)), {
        json: { showId: "show-1", notes: "Front row" },
      });
    } finally {
      fetchMock.mock.restore();
    }
  });
});
