import { expect, it, vi } from "vitest";
import { HostedProjects } from "./hosted-projects";
import type { ReceiverHost } from "./receiver";

it("tells another computer the limits of its usual sign-in only, without the saved resets", async () => {
  const dispatch = vi.fn(async () => ({
    provider: "codex",
    windows: [],
    message: null,
    resets: { count: 1, usable: 1, credits: [{ id: "c", expiresAt: null }] },
  }));
  const hosted = new HostedProjects({ dispatch } as unknown as ReceiverHost);
  const usage = await hosted.handle(
    "computerCall",
    ["providerUsage", ["codex", true, "work", "another-computer"]],
    { id: "laptop", name: "Laptop" },
  );
  expect(dispatch).toHaveBeenCalledWith("providerUsage", ["codex", true]);
  expect(usage).toMatchObject({ provider: "codex", resets: null });
});
