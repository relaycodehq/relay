// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { ChatSummary } from "../../../shared/projects";
import { startedFamilies } from "../../../shared/started-families";
import { bindings } from "../../lib/shortcuts";
import { useActivityKeys } from "./useActivityKeys";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

async function renderActivity(open: () => void) {
  function Probe() {
    useActivityKeys({
      active: [],
      cards: [open],
      threads: [],
      loaded: true,
      chatId: undefined,
      jumping: true,
      actions: { settle: () => {} },
    });
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Probe />));
}

function pressJumpToFirst() {
  const combo = bindings("jump-thread")[0]!;
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      code: "Digit1",
      key: "1",
      altKey: combo.alt,
      ctrlKey: combo.ctrl,
      metaKey: combo.meta,
      shiftKey: combo.shift,
      bubbles: true,
      cancelable: true,
    }),
  );
}

it("opens the first card from its digit", async () => {
  const open = vi.fn();
  await renderActivity(open);
  pressJumpToFirst();
  expect(open).toHaveBeenCalledTimes(1);
});

it("leaves the cards behind an open dialog alone", async () => {
  const open = vi.fn();
  await renderActivity(open);
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  document.body.append(dialog);
  pressJumpToFirst();
  expect(open).not.toHaveBeenCalled();
});

it("still jumps out of Settings", async () => {
  const open = vi.fn();
  await renderActivity(open);
  const settings = document.createElement("div");
  settings.className = "settings-screen";
  document.body.append(settings);
  pressJumpToFirst();
  expect(open).toHaveBeenCalledTimes(1);
});

it("steps from the family lead's card for a second opinion on a started thread", async () => {
  const make = (patch: Partial<ChatSummary>): ChatSummary => ({
    id: "c",
    projectId: "p",
    title: "Thread",
    scope: { kind: "project" },
    created: 1_000,
    updated: 5_000,
    ...patch,
  });
  const active = [
    make({ id: "a", updated: 9_000 }),
    make({
      id: "opinion",
      updated: 8_500,
      startedBy: { chatId: "worker", agent: "claude", secondOpinionOn: "m1" },
    }),
    make({
      id: "worker",
      updated: 8_000,
      startedBy: { chatId: "lead", agent: "codex" },
    }),
    make({ id: "lead", updated: 7_000 }),
    make({ id: "c", updated: 5_000 }),
  ];
  const families = startedFamilies(active);
  const opened: string[] = [];
  function Probe() {
    useActivityKeys({
      active,
      cards: [],
      threads: families.cards.map((t) => ({
        id: t.id,
        open: () => opened.push(t.id),
      })),
      loaded: true,
      chatId: "opinion",
      jumping: true,
      actions: { settle: () => {} },
    });
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Probe />));

  const press = (id: "next-thread" | "prev-thread") => {
    const combo = bindings(id)[0]!;
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: combo.code,
        altKey: combo.alt,
        ctrlKey: combo.ctrl,
        metaKey: combo.meta,
        shiftKey: combo.shift,
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  press("next-thread");
  press("prev-thread");
  expect(opened).toEqual(["c", "a"]);
});
