// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usageProviders } from "../../../shared/agents";
import type { ProviderUsage } from "../../../shared/provider-usage";
import { api } from "../../lib/api";
import { ModelPickerFooter } from "./ModelPickerFooter";
import type { Category } from "./model-picker-catalog";
import { usePickerUsage } from "./usePickerUsage";

vi.mock("../../lib/while-shown", () => ({
  everyWhileShown: () => () => {},
}));

vi.mock("../../lib/api", () => ({ api: { providerUsage: vi.fn() } }));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
const usage = vi.mocked(api.providerUsage);

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  usage.mockImplementation(async (provider) => ({
    provider,
    windows: [],
    message: `${provider} says`,
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.clearAllMocks();
});

const asked = () => new Set(usage.mock.calls.map(([provider]) => provider));

async function render(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>{node}</QueryClientProvider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

let latest: ReturnType<typeof usePickerUsage>;

function Probe({ computer }: { computer?: { id: string } }) {
  latest = usePickerUsage(true, { of: () => "here", chatId: "t" }, computer);
  return null;
}

it("reads every agent that reports usage for a project on this computer", async () => {
  await render(<Probe />);
  expect(asked()).toEqual(new Set(usageProviders));
  expect(asked().has("opencode")).toBe(true);
  expect(Object.keys(latest.usage).sort()).toEqual([...usageProviders].sort());
});

it("reads a project's limits from the computer it lives on, not from this one", async () => {
  await render(<Probe computer={{ id: "mini" }} />);
  expect(asked()).toEqual(new Set(usageProviders));
  for (const [, , account, there] of usage.mock.calls)
    expect([account, there]).toEqual([
      "default",
      { computerId: "mini", chatId: "t" },
    ]);
  expect(latest.usage.opencode?.message).toBe("opencode says");
});

const mini = { id: "mini", name: "Mini" };

/** The footer of a tab, for a thread whose agent is OpenCode. */
const footer = (category: Category, computer?: typeof mini) => (
  <ModelPickerFooter
    category={category}
    provider="opencode"
    computer={computer}
    usage={{ usage: {}, staleSince: {}, now: Date.now() }}
  />
);

it.each(["favorites", "opencode"] as const)(
  "names the computer whose limits it shows on the %s tab",
  async (category) => {
    await render(footer(category, mini));
    expect(host.textContent).toContain("OpenCode · Mini");
    expect(host.textContent).not.toContain("Doesn't report usage");
  },
);

it("marks limits it can't read again as out of date", async () => {
  const reading: ProviderUsage = {
    provider: "opencode",
    message: null,
    windows: [
      { kind: "weekly", usedPercent: 40, resetsAt: null, periodMs: 1000 },
    ],
  };
  const now = Date.now();
  const read = (staleSince?: number) =>
    render(
      <ModelPickerFooter
        category="opencode"
        provider="opencode"
        computer={mini}
        usage={{
          usage: { opencode: reading },
          staleSince: { opencode: staleSince },
          now,
        }}
      />,
    );
  await read();
  expect(host.querySelector(".usage-stale")).toBeNull();
  await read(now - 10_000);
  expect(host.querySelector(".usage-stale")?.textContent).toBe("Out of date");
  await read(now - 7 * 60_000);
  expect(host.querySelector(".usage-stale")?.textContent).toBe("7m old");
});

it.each(["favorites", "opencode"] as const)(
  "names no computer for a project on this one, on the %s tab",
  async (category) => {
    await render(footer(category));
    expect(host.textContent).not.toContain("Mini");
    expect(host.textContent).not.toContain("Doesn't report usage");
    expect(host.textContent).toContain("Checking usage");
    expect(host.textContent?.includes("Refresh models")).toBe(
      category === "opencode",
    );
  },
);
