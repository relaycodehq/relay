// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import type { ChatSummary, Project } from "../../../shared/projects";

vi.mock("../../lib/api", () => ({
  api: new Proxy(
    {},
    {
      get: () => () => () => {},
    },
  ),
}));

import { composerComputer } from "./ThreadComposer";

const localProject = { id: "p1", name: "Local" } as Project;

const remoteProject = {
  id: "p2",
  name: "Remote",
  computer: { id: "c1", name: "Server", projectId: "rp2" },
} as Project;

it("uses the project's computer when the project lives on a paired computer", () => {
  expect(composerComputer(remoteProject, undefined)).toEqual(
    remoteProject.computer,
  );
});

it("uses the handoff target computer for a live-away thread on a local project", () => {
  const chat = {
    id: "chat-1",
    sentTo: {
      id: "h1",
      computerId: "c2",
      computer: "BuildBox",
      at: 1,
      state: "away",
      live: true,
    },
  } as ChatSummary;

  expect(composerComputer(localProject, chat)).toEqual({
    id: "c2",
    name: "BuildBox",
  });
});

it("returns undefined for local threads and non-live handoffs", () => {
  const local = { id: "chat-1" } as ChatSummary;
  const sending = {
    id: "chat-2",
    sentTo: {
      id: "h2",
      computerId: "c2",
      computer: "BuildBox",
      at: 1,
      state: "sending",
      live: true,
    },
  } as ChatSummary;

  expect(composerComputer(localProject, local)).toBeUndefined();
  expect(composerComputer(localProject, sending)).toBeUndefined();
});
