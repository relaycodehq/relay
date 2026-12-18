import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { ChatSummary } from "../../shared/projects";
import { HostedProjects } from "./hosted-projects";
import type { ReceiverHost } from "./receiver";

vi.mock("../agents/accounts", () => ({
  accountFor: (_provider: string, pinned?: string) => pinned ?? "in-use",
}));

afterEach(() => vi.clearAllMocks());

const own = randomUUID();
const handed = { id: randomUUID(), deviceId: "laptop" };
const handedByAnother = { id: randomUUID(), deviceId: "desktop" };

const thread = (id: string, account: string, more: object = {}) =>
  ({
    id,
    scope: { kind: "project" },
    accounts: { codex: account },
    ...more,
  }) as ChatSummary;

const threads = [
  thread(own, "work"),
  thread(randomUUID(), "home", { cameFrom: handed }),
  thread(randomUUID(), "secret", { cameFrom: handedByAnother }),
];

const dispatch = vi.fn(async () => ({
  provider: "codex",
  windows: [],
  message: null,
  resets: { count: 1, usable: 1, credits: [{ id: "c", expiresAt: null }] },
}));

const hosted = new HostedProjects({
  dispatch,
  projects: async () => [{ id: "p" }],
  chats: { list: () => threads },
} as unknown as ReceiverHost);

const usage = (...args: unknown[]) =>
  hosted.handle("computerCall", ["providerUsage", args], {
    id: "laptop",
    name: "Laptop",
  });

it.each([
  ["a thread of its own", own, "work"],
  ["one the computer handed here", handed.id, "home"],
  ["one another computer handed here", handedByAnother.id, "in-use"],
  ["no thread yet", undefined, "in-use"],
])("reads the limits of the account of %s", async (_, threadId, account) => {
  await usage("codex", true, threadId);
  expect(dispatch).toHaveBeenCalledWith("providerUsage", [
    "codex",
    true,
    account,
  ]);
});

it("takes no computer to ask on from here, and keeps saved resets to itself", async () => {
  const answer = await usage("opencode", false, undefined, "a-third-computer");
  expect(dispatch).toHaveBeenCalledWith("providerUsage", [
    "opencode",
    false,
    undefined,
  ]);
  expect(answer).toMatchObject({ resets: null });
});
