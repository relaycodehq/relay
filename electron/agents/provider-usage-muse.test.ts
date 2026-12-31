import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_MS, type ProviderUsage } from "../../shared/provider-usage";

const readMuseUsage = vi.fn<() => Promise<ProviderUsage>>();
const clearMuseUsage = vi.fn<() => void>();
const museSeenRevision = vi.fn<() => number>();
const museTurnUsage = vi.fn<
  (afterRevision: number) => { revision: number; usage: ProviderUsage } | undefined
>();

vi.mock("./muse", () => ({
  readMuseUsage: () => readMuseUsage(),
  clearMuseUsage: () => clearMuseUsage(),
  museSeenRevision: () => museSeenRevision(),
  museTurnUsage: (after: number) => museTurnUsage(after),
}));

const { clearProviderUsage, readProviderUsage } = await import("./provider-usage");

const sample = (usedPercent: number): ProviderUsage => ({
  provider: "muse",
  message: null,
  windows: [
    {
      kind: "session",
      usedPercent,
      resetsAt: 2_000_000,
      periodMs: SESSION_MS,
    },
  ],
});

const emptySample = (): ProviderUsage => ({
  provider: "muse",
  windows: [],
  message: "Sign in with muse",
});

let now = 0;

beforeEach(() => {
  readMuseUsage.mockReset();
  clearMuseUsage.mockReset();
  museSeenRevision.mockReset().mockReturnValue(0);
  museTurnUsage.mockReset().mockReturnValue(undefined);
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  clearProviderUsage("muse");
  clearMuseUsage.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("muse usage caching and invalidation", () => {
  it("holds a reading with windows for 90 seconds, past Muse's refresh limit", async () => {
    readMuseUsage.mockResolvedValue(sample(10));

    await readProviderUsage("muse");
    now += 61_000;
    await readProviderUsage("muse");
    expect(readMuseUsage).toHaveBeenCalledTimes(1);

    now += 30_000;
    await readProviderUsage("muse");
    expect(readMuseUsage).toHaveBeenCalledTimes(2);
  });

  it("holds an empty reading for 60 seconds", async () => {
    readMuseUsage.mockResolvedValue(emptySample());

    await readProviderUsage("muse");
    now += 30_000;
    await readProviderUsage("muse");
    expect(readMuseUsage).toHaveBeenCalledTimes(1);

    now += 31_000;
    await readProviderUsage("muse");
    expect(readMuseUsage).toHaveBeenCalledTimes(2);
  });

  it("clears Muse's remembered usage and cache when its provider usage is cleared", async () => {
    readMuseUsage.mockResolvedValue(sample(10));

    await readProviderUsage("muse");
    clearProviderUsage("muse");
    expect(clearMuseUsage).toHaveBeenCalledTimes(1);

    await readProviderUsage("muse");
    expect(readMuseUsage).toHaveBeenCalledTimes(2);
  });

  it("discards a late read started before the provider usage was cleared", async () => {
    let resolveStale!: (value: ProviderUsage) => void;
    readMuseUsage.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveStale = resolve;
      }),
    );
    const stale = readProviderUsage("muse", true);

    clearProviderUsage("muse");
    readMuseUsage.mockResolvedValue(sample(40));
    const fresh = readProviderUsage("muse");

    resolveStale(sample(99));
    await stale;

    expect((await fresh).windows[0]?.usedPercent).toBe(40);
    expect((await readProviderUsage("muse")).windows[0]?.usedPercent).toBe(40);
    expect(readMuseUsage).toHaveBeenCalledTimes(2);
  });

  it("surfaces a newer turn reading on the next poll within the 90s TTL without drifting refresh cadence", async () => {
    readMuseUsage.mockResolvedValueOnce(sample(10));
    await readProviderUsage("muse");

    // Turn observes 35% during the 90s cache window.
    museSeenRevision.mockReturnValue(1);
    museTurnUsage.mockImplementation((after) =>
      after < 1 ? { revision: 1, usage: sample(35) } : undefined,
    );

    now += 60_000;
    const fromTurn = await readProviderUsage("muse");
    expect(fromTurn.windows[0]?.usedPercent).toBe(35);
    expect(readMuseUsage).toHaveBeenCalledTimes(1);

    // 31s later (91s from initial refresh), the scheduled catalog refresh runs.
    readMuseUsage.mockResolvedValueOnce(sample(42));
    now += 31_000;
    const refreshed = await readProviderUsage("muse");
    expect(refreshed.windows[0]?.usedPercent).toBe(42);
    expect(readMuseUsage).toHaveBeenCalledTimes(2);
  });
});
