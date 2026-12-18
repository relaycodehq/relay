import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { ApiContext } from "./context";
import { providerUsageHandlers } from "./provider-usage";

const computerId = randomUUID();
const thereId = randomUUID();
const away = { id: randomUUID(), sentTo: { computerId, id: thereId } };

const awayElsewhere = {
  id: randomUUID(),
  sentTo: { computerId: randomUUID(), id: randomUUID() },
};

it.each([
  ["a thread there by its id there", away.id, thereId],
  ["no thread for one on another computer", awayElsewhere.id, undefined],
  ["no thread for a new one", undefined, undefined],
])("asks the paired computer about %s", async (_, chatId, asked) => {
  const providerUsage = vi.fn();
  const api = providerUsageHandlers({
    store: { get: () => ({ chats: [away, awayElsewhere] }) },
    handoffs: () => ({ remote: { providerUsage } }),
  } as unknown as ApiContext);
  await api.providerUsage([
    "codex",
    true,
    "default",
    { computerId, ...(chatId ? { chatId } : {}) },
  ]);
  expect(providerUsage).toHaveBeenCalledWith(computerId, "codex", true, asked);
});
