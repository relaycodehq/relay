import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { LiveThreads } from "./live-threads";
import { RemoteStatuses } from "./remote-statuses";

it("chunks handoffStatus refreshes past the 200-id cap and merges all statuses", async () => {
  const computerId = randomUUID();
  const projectId = randomUUID();
  const chats = Array.from({ length: 205 }, (_, i) => ({
    id: randomUUID(),
    projectId,
    title: `Thread ${i}`,
    scope: { kind: "project" as const },
    created: 1,
    updated: 1,
    sentTo: {
      id: randomUUID(),
      computerId,
      computer: "RemoteBox",
      at: 1,
      state: "away" as const,
      live: true as const,
    },
  }));
  const byHandoff = new Map<string, (typeof chats)[number]>(
    chats.map((c) => [c.sentTo.id, c]),
  );
  const liveThreads = new LiveThreads(
    {
      projects: async () => [{ id: projectId, name: "Repo", path: "/tmp/repo" }],
      chats: {
        list: () =>
          chats.map((c) => ({
            ...c,
            cameFrom: {
              id: c.sentTo.id,
              deviceId: "dev-1",
              computer: "Local",
              at: 1,
              carried: 0,
              tip: "",
            },
            sentTo: undefined,
          })),
        handoffs: {
          handedOver: (id: string) => {
            const c = byHandoff.get(id);
            return c
              ? {
                  ...c,
                  cameFrom: {
                    id,
                    deviceId: "dev-1",
                    computer: "Local",
                    at: 1,
                    carried: 0,
                    tip: "",
                  },
                  sentTo: undefined,
                }
              : undefined;
          },
          latestTurn: async () => ({ latest: "Done" }),
        },
      },
    } as never,
    {} as never,
    () => undefined,
  );
  const batches: number[] = [];
  const client = {
    call: async (method: string, ids: string[]) => {
      batches.push(ids.length);
      return liveThreads.handle(method as "handoffStatus", [ids], "dev-1");
    },
  };
  const statuses = new RemoteStatuses(
    { get: () => ({ chats }) } as never,
    {
      list: () => [{ id: computerId, name: "RemoteBox", status: "online" }],
      status: () => "online",
      connected: async () => client,
    } as never,
    { get: () => ({ id: projectId, name: "Repo" }) } as never,
    { known: () => undefined, get: async () => undefined } as never,
    5_000,
  );

  const views = await statuses.views();

  expect(batches).toEqual([200, 5]);
  expect(Object.values(views).every((v) => v.remote?.latest === "Done")).toBe(
    true,
  );
  const overview = await statuses.overview();
  expect(overview.computers[0]!.threads.every((t) => t.state === "finished")).toBe(
    true,
  );
});
