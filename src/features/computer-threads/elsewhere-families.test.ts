import { expect, it } from "vitest";
import type { ComputerThreads } from "../../../shared/computer-threads";
import type { ListedThread } from "./ComputerThreadRow";
import { elsewhereFamilies } from "./elsewhere-families";

const thread = (
  id: string,
  updated: number,
  more: Partial<ListedThread> = {},
): ListedThread => ({
  id,
  projectId: "p",
  title: id,
  scope: { kind: "project" },
  updated,
  section: "active",
  ...more,
});

const by = (chatId: string) => ({
  startedBy: { chatId, agent: "antigravity" as const },
});

const computer = (id: string, threads: ListedThread[]): ComputerThreads => ({
  id,
  name: id,
  online: true,
  projects: [],
  threads,
});

const active = (_: ComputerThreads, t: ListedThread) => t.section === "active";

const outline = (computers: ComputerThreads[]) =>
  elsewhereFamilies(computers, active).map((card) => [
    card.thread.id,
    card.started.map((t) => t.id),
  ]);

it("puts the threads a lead's agent started under it, working ones first", () => {
  const dell = computer("dell", [
    thread("review", 3, by("lead")),
    thread("worker", 2, { ...by("lead"), running: true }),
    thread("lead", 1, { running: true }),
  ]);
  expect(outline([dell])).toEqual([["lead", ["worker", "review"]]]);
});

it("keeps a started thread whose lead isn't shown on its own", () => {
  const dell = computer("dell", [
    thread("worker", 2, by("lead")),
    thread("lead", 1, { section: "settled" }),
  ]);
  expect(outline([dell])).toEqual([["worker", []]]);
});

it("sorts every computer's cards together, and lists an older computer's flat", () => {
  const dell = computer("dell", [thread("a", 3), thread("c", 1)]);
  const mini = computer("mini", [thread("b", 2)]);
  expect(outline([dell, mini])).toEqual([
    ["a", []],
    ["b", []],
    ["c", []],
  ]);
});
