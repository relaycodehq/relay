import { expect, it, vi } from "vitest";
import type { ProjectChat, ProjectChatSend } from "../../../shared/projects";
import { defaultAISettings } from "../../../shared/settings";
import { ActiveTurns } from "../active";
import { threadControl } from "../control";
import type { ChatCore } from "../core";
import { ChatQueue } from "../queue";
import { TurnCompactions } from "./compaction";

function coldFixture() {
  let closing = false;
  const nowMs = Date.now();
  const chat = {
    id: "chat-cold",
    projectId: "proj-1",
    scope: { kind: "project" },
    created: nowMs - 60_000,
    updated: nowMs - 60_000,
    sessions: { claude: { thread: "sess-1" } },
    messages: [
      {
        id: "a1",
        role: "assistant",
        body: "Earlier answer",
        provider: "claude",
        status: "complete",
        created: nowMs - 60_000,
        version: 1,
        context: {
          usedTokens: 150_000,
          cache: { at: nowMs - 60_000, ttlMs: 10_000 },
        },
      },
    ],
  } as unknown as ProjectChat;

  const core = {
    store: {
      get: () => ({ autoCompact: { cold: true, idle: false } }),
      aiSettings: () => defaultAISettings,
    },
    storage: {
      load: async () => chat,
      save: vi.fn(async () => {}),
      cached: () => chat,
    },
    active: new ActiveTurns(() => {}),
    control: threadControl(),
    closing: () => closing,
    emit: vi.fn(),
  } as unknown as ChatCore;

  const queue = new ChatQueue(
    core,
    {} as never,
    { busy: () => false },
    { sendNow: vi.fn(async () => {}), compactNow: vi.fn(async () => {}) },
  );
  const worktrees = {
    root: vi.fn(async () => "/tmp/project"),
  };
  const runner = { run: vi.fn() };
  const compactions = new TurnCompactions(
    core,
    worktrees as never,
    runner as never,
    { busy: () => false } as never,
    queue,
    {} as never,
  );
  const input: ProjectChatSend = {
    id: "user-1",
    body: "Ship it",
    provider: "claude",
    to: "claude",
    choice: defaultAISettings.questions,
    runtimeMode: "approval-required",
    interactionMode: "default",
  };
  return {
    chat,
    core,
    worktrees,
    runner,
    compactions,
    input,
    setClosing: (value: boolean) => {
      closing = value;
    },
  };
}

it("drops the queued message and throws when shutdown begins during cold compaction setup", async () => {
  const f = coldFixture();
  f.worktrees.root.mockImplementationOnce(async () => {
    f.setClosing(true);
    return "/tmp/project";
  });

  await expect(f.compactions.firstIfCold(f.chat.id, f.input)).rejects.toThrow(
    "Relay is closing.",
  );
  expect(f.chat.queue ?? []).toEqual([]);
  expect(f.runner.run).not.toHaveBeenCalled();
});

it("refuses before queueing when Relay is already closing, while idle compaction returns quietly", async () => {
  const f = coldFixture();
  f.setClosing(true);

  await expect(f.compactions.firstIfCold(f.chat.id, f.input)).rejects.toThrow(
    "Relay is closing.",
  );
  expect(f.chat.queue ?? []).toEqual([]);

  await expect(
    f.compactions.now(f.chat.id, undefined, undefined, "idle"),
  ).resolves.toBeUndefined();
  expect(f.runner.run).not.toHaveBeenCalled();
});
