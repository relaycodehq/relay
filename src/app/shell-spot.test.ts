import { describe, expect, it } from "vitest";
import { sameSpot, type ShellSpot } from "./shell-spot";

const draft: ShellSpot = {
  projectId: "p1",
  chatId: null,
  draftId: "d1",
  surface: "project",
};

describe("sameSpot", () => {
  it("is the same while the same draft shows", () => {
    expect(sameSpot(draft, { ...draft })).toBe(true);
  });

  it("moves with another thread, draft, project or page", () => {
    expect(sameSpot(draft, { ...draft, chatId: "c1" })).toBe(false);
    expect(sameSpot(draft, { ...draft, draftId: "d2" })).toBe(false);
    expect(sameSpot(draft, { ...draft, projectId: "p2" })).toBe(false);
    expect(sameSpot(draft, { ...draft, surface: "inbox" })).toBe(false);
    expect(sameSpot(draft, { ...draft, surface: "usage" })).toBe(false);
  });

  it("ignores the draft once a thread is open", () => {
    const open = { ...draft, chatId: "c1" };
    expect(sameSpot(open, { ...open, draftId: "d2" })).toBe(true);
    expect(sameSpot(open, { ...open, chatId: "c2" })).toBe(false);
  });

  it("distinguishes PR scopes on the same draft when pull is given", () => {
    const pr1 = { owner: "o", name: "r", number: 1 };
    const pr2 = { owner: "o", name: "r", number: 2 };
    expect(sameSpot({ ...draft, pull: pr1 }, { ...draft, pull: pr1 })).toBe(
      true,
    );
    expect(sameSpot({ ...draft, pull: pr1 }, { ...draft, pull: pr2 })).toBe(
      false,
    );
    expect(sameSpot({ ...draft, pull: pr1 }, { ...draft, pull: null })).toBe(
      false,
    );
    expect(sameSpot({ ...draft, pull: pr1 }, draft)).toBe(true);
  });
});
