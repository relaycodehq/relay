import { beforeEach, describe, expect, it, vi } from "vitest";
import { MuseRequestError } from "./connection";

const fake = vi.hoisted(() => ({
  request: vi.fn<(method: string, params: unknown) => Promise<unknown>>(),
  close: vi.fn<() => void>(),
  retire: vi.fn<() => void>(),
  experimental: true,
}));

vi.mock("./catalog", () => ({
  withCatalog: async (ask: (agent: unknown, retire: () => void) => Promise<unknown>) =>
    ask(
      {
        experimental: fake.experimental,
        connection: { request: fake.request },
        close: fake.close,
      },
      fake.retire,
    ),
}));

const {
  clearMuseUsage,
  museSeenRevision,
  museTurnUsage,
  museUsageGeneration,
  museUsageSeen,
  readMuseUsage,
} = await import("./usage");

const reading = (usedPercent: number, observedAtMs: number, weeklyPercent?: number) => ({
  observedAtMs,
  tier: "pro",
  window: { usedPercent, resetsAtMs: 2_000_000, windowDurationMins: 300 },
  ...(weeklyPercent === undefined
    ? {}
    : { weekly: { usedPercent: weeklyPercent, resetsAtMs: 9_000_000 } }),
});

/** Muse 1.4.28's `usageRefreshUnavailable`: no Meta-account login on the host. */
const unavailableError = () =>
  new MuseRequestError(
    -32081,
    "usage/refresh needs a Meta-account login on this host",
    "usageRefreshUnavailable",
    { kind: "usageRefreshUnavailable" },
    "usage/refresh",
  );

/** Muse 1.4.28's `usageRefreshFailed`, with the documented `failureKind`. */
const failedError = (failureKind: string) =>
  new MuseRequestError(
    -32082,
    "usage/refresh failed",
    "usageRefreshFailed",
    { kind: "usageRefreshFailed", failureKind, retryable: failureKind === "transient" },
    "usage/refresh",
  );

const rateLimitedError = () =>
  new MuseRequestError(
    -32080,
    "usage refresh rate limited",
    "usageRefreshRateLimited",
    { kind: "usageRefreshRateLimited", retryAfterMs: 60_000, retryable: true },
    "usage/refresh",
  );

/** `-32601` method not found, with or without a `data.kind` to branch on. */
const methodNotFoundError = (kind?: string) =>
  new MuseRequestError(
    -32601,
    "Method not found",
    kind,
    kind ? { kind } : {},
    "usage/refresh",
  );

const authRequiredError = () =>
  new MuseRequestError(
    -32030,
    "missing meta credentials: run `muse login`",
    "authRequired",
    { kind: "authRequired" },
    "usage/refresh",
  );

/** Answers `usage/refresh` with `value` and `usage/read` with `readValue`. */
function answerWith(value: unknown, readValue: unknown = {}) {
  fake.request.mockImplementation(async (method: string) => {
    if (method === "usage/refresh") return value;
    if (method === "usage/read") return readValue;
    throw new Error(`unexpected ${method}`);
  });
}

/** Refuses `usage/refresh` with `error` and answers `usage/read` with `readValue`. */
function refuseRefreshWith(error: MuseRequestError, readValue: unknown = {}) {
  fake.request.mockImplementation(async (method: string) => {
    if (method === "usage/refresh") throw error;
    if (method === "usage/read") return readValue;
    throw new Error(`unexpected ${method}`);
  });
}

const methodsCalled = () => fake.request.mock.calls.map(([method]) => method);

beforeEach(() => {
  clearMuseUsage();
  fake.request.mockReset();
  fake.close.mockReset();
  fake.retire.mockReset();
  fake.experimental = true;
});

describe("readMuseUsage via usage/refresh", () => {
  it("shows session and weekly windows from a fresh refresh, with no prior turn", async () => {
    answerWith({ usage: reading(25, 1000, 40), subscriptionActive: true });

    const usage = await readMuseUsage();

    expect(usage.provider).toBe("muse");
    expect(usage.message).toBeNull();
    expect(usage.windows).toMatchObject([
      { kind: "session", usedPercent: 25, resetsAt: 2_000_000 },
      { kind: "weekly", usedPercent: 40, resetsAt: 9_000_000 },
    ]);
    expect(methodsCalled()).toEqual(["usage/refresh"]);
    expect(fake.retire).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
  });

  it("keeps a newer turn observation over an older refresh", async () => {
    museUsageSeen(reading(80, 2000));
    answerWith({ usage: reading(10, 1000) });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(80);
  });

  it("takes a newer refresh over an older turn observation", async () => {
    museUsageSeen(reading(80, 1000));
    answerWith({ usage: reading(10, 2000) });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(10);
  });

  it("clears stale limits and says there is no subscription when refresh says so", async () => {
    museUsageSeen(reading(80, 1000));
    answerWith({ subscriptionActive: false });

    const usage = await readMuseUsage();

    expect(usage).toEqual({
      provider: "muse",
      windows: [],
      message: "No active Muse subscription",
    });

    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "No usage limits reported",
    });
  });

  it("keeps the remembered reading for an active subscriber given no usage", async () => {
    museUsageSeen(reading(33, 1000));
    answerWith({ subscriptionActive: true });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(33);
    expect(usage.message).toBeNull();
  });

  it("says no limits were reported for an active subscriber with nothing remembered", async () => {
    answerWith({ subscriptionActive: true });

    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "No usage limits reported",
    });
  });

  it("does not return a late read's stale windows after a clear, nor remember them", async () => {
    let resolveRefresh!: (value: unknown) => void;
    fake.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    const stale = readMuseUsage();

    clearMuseUsage();
    resolveRefresh({ usage: reading(99, 9000) });
    const staleUsage = await stale;

    expect(staleUsage.windows).toEqual([]);
    expect(staleUsage.message).toBe("Couldn't read usage");

    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "No usage limits reported",
    });
  });

  it("retires the stuck host on a refresh timeout and keeps the remembered reading", async () => {
    museUsageSeen(reading(70, 1000));
    fake.request.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const pending = readMuseUsage();
      await vi.advanceTimersByTimeAsync(15_000);
      const usage = await pending;

      expect(usage.windows[0]?.usedPercent).toBe(70);
      expect(fake.retire).toHaveBeenCalledTimes(1);
      expect(fake.close).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says usage couldn't be read on a refresh timeout with nothing remembered", async () => {
    fake.request.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers();
    try {
      const pending = readMuseUsage();
      await vi.advanceTimersByTimeAsync(15_000);

      await expect(pending).resolves.toEqual({
        provider: "muse",
        windows: [],
        message: "Couldn't read usage",
      });
      expect(fake.retire).toHaveBeenCalledTimes(1);
      expect(fake.close).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores turn usage notifications from a superseded sign-in generation", async () => {
    const oldGeneration = museUsageGeneration();
    const before = museSeenRevision();
    clearMuseUsage();

    museUsageSeen(reading(99, 9000), oldGeneration);

    expect(museSeenRevision()).toBe(before);
    expect(museTurnUsage(before)).toBeUndefined();
    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "No usage limits reported",
    });

    // Also must not overwrite a newer sign-in's reading even with a later timestamp.
    answerWith({ usage: reading(20, 1000) });
    await readMuseUsage();
    museUsageSeen(reading(99, 9999), oldGeneration);
    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toMatchObject({
      windows: [{ kind: "session", usedPercent: 20 }],
    });
  });
});

describe("readMuseUsage sign-in refusals", () => {
  it("needs a Meta account sign-in when refresh is unavailable, and retires that host", async () => {
    museUsageSeen(reading(80, 1000));
    refuseRefreshWith(unavailableError(), { usage: reading(66, 2000) });

    const usage = await readMuseUsage();

    expect(usage).toEqual({
      provider: "muse",
      windows: [],
      message: "Muse limits need a Meta account sign-in",
    });
    expect(methodsCalled()).toEqual(["usage/refresh"]);
    expect(fake.retire).toHaveBeenCalledTimes(1);
    expect(fake.close).not.toHaveBeenCalled();

    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toMatchObject({
      message: "No usage limits reported",
    });
  });

  it("asks for sign-in when refresh needs auth, and retires that host", async () => {
    museUsageSeen(reading(80, 1000));
    fake.request.mockRejectedValue(authRequiredError());

    const usage = await readMuseUsage();

    expect(usage).toEqual({ provider: "muse", windows: [], message: "Sign in with muse" });
    expect(methodsCalled()).toEqual(["usage/refresh"]);
    expect(fake.retire).toHaveBeenCalledTimes(1);
    expect(fake.close).not.toHaveBeenCalled();

    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toMatchObject({
      message: "No usage limits reported",
    });
  });

  it("asks to sign in again when the credential was rejected, and retires that host", async () => {
    museUsageSeen(reading(80, 1000));
    refuseRefreshWith(failedError("credential_rejected"));

    const usage = await readMuseUsage();

    expect(usage).toEqual({
      provider: "muse",
      windows: [],
      message: "Sign in with muse again",
    });
    expect(fake.retire).toHaveBeenCalledTimes(1);
    expect(fake.close).not.toHaveBeenCalled();

    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toMatchObject({
      message: "No usage limits reported",
    });
  });

  it("says there is no subscription when payment is required, without retiring the host", async () => {
    museUsageSeen(reading(80, 1000));
    refuseRefreshWith(failedError("payment_subscription_required"));

    const usage = await readMuseUsage();

    expect(usage).toEqual({
      provider: "muse",
      windows: [],
      message: "No active Muse subscription",
    });
    expect(fake.retire).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();

    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toMatchObject({
      message: "No usage limits reported",
    });
  });

  it("retires the host and asks for sign-in when usage/read returns authRequired", async () => {
    fake.experimental = false;
    museUsageSeen(reading(80, 1000));
    fake.request.mockImplementation(async (method: string) => {
      if (method === "usage/read") throw authRequiredError();
      throw new Error(`unexpected ${method}`);
    });

    const usage = await readMuseUsage();

    expect(usage).toEqual({ provider: "muse", windows: [], message: "Sign in with muse" });
    expect(methodsCalled()).toEqual(["usage/read"]);
    expect(fake.retire).toHaveBeenCalledTimes(1);
    expect(fake.close).not.toHaveBeenCalled();

    fake.experimental = true;
    answerWith({ subscriptionActive: true });
    await expect(readMuseUsage()).resolves.toMatchObject({
      message: "No usage limits reported",
    });
  });

  it("retires the host when the usage/read fallback after a transient refusal returns authRequired", async () => {
    museUsageSeen(reading(80, 1000));
    fake.request.mockImplementation(async (method: string) => {
      if (method === "usage/refresh") throw failedError("transient");
      if (method === "usage/read") throw authRequiredError();
      throw new Error(`unexpected ${method}`);
    });

    const usage = await readMuseUsage();

    expect(usage).toEqual({ provider: "muse", windows: [], message: "Sign in with muse" });
    expect(methodsCalled()).toEqual(["usage/refresh", "usage/read"]);
    expect(fake.retire).toHaveBeenCalledTimes(1);
    expect(fake.close).not.toHaveBeenCalled();
  });

  it("keeps cached limits and the host when usage/read fails with a non-auth error mentioning credentials", async () => {
    museUsageSeen(reading(80, 1000));
    fake.request.mockImplementation(async (method: string) => {
      if (method === "usage/refresh") throw failedError("transient");
      if (method === "usage/read")
        throw new MuseRequestError(
          -32603,
          "credential service timed out while checking login",
          "internalError",
          { kind: "internalError" },
          "usage/read",
        );
      throw new Error(`unexpected ${method}`);
    });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(80);
    expect(usage.message).toBeNull();
    expect(fake.retire).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
  });
});

describe("readMuseUsage fallbacks", () => {
  it("falls back to usage/read when usage/refresh is not found", async () => {
    refuseRefreshWith(methodNotFoundError("methodNotFound"), { usage: reading(45, 1000) });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(45);
    expect(methodsCalled()).toEqual(["usage/refresh", "usage/read"]);
  });

  it("falls back to usage/read on a bare -32601 with no data.kind", async () => {
    refuseRefreshWith(methodNotFoundError(), { usage: reading(45, 1000) });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(45);
    expect(methodsCalled()).toEqual(["usage/refresh", "usage/read"]);
  });

  it("falls back to usage/read when experimental MSP is required", async () => {
    refuseRefreshWith(methodNotFoundError("experimentalRequired"), {
      usage: reading(45, 1000),
    });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(45);
    expect(methodsCalled()).toEqual(["usage/refresh", "usage/read"]);
  });

  it("says limits show after the first answer when older Muse has seen none", async () => {
    refuseRefreshWith(methodNotFoundError(), {});

    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "Shows after the first Muse answer",
    });
  });

  it("reads usage/read directly when the host is not experimental", async () => {
    fake.experimental = false;
    answerWith({ usage: reading(99, 1000) }, { usage: reading(45, 1000) });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(45);
    expect(methodsCalled()).toEqual(["usage/read"]);
  });

  it("says limits show after the first answer when a non-experimental host has seen none", async () => {
    fake.experimental = false;
    answerWith({}, {});

    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "Shows after the first Muse answer",
    });
  });

  it("falls back to the cached usage/read when refresh is rate limited", async () => {
    refuseRefreshWith(rateLimitedError(), { usage: reading(55, 1000) });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(55);
    expect(methodsCalled()).toEqual(["usage/refresh", "usage/read"]);
    expect(fake.retire).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
  });

  it("falls back to the remembered reading when refresh is rate limited", async () => {
    museUsageSeen(reading(55, 1000));
    refuseRefreshWith(rateLimitedError(), {});

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(55);
  });

  it("says usage is rate limited when refresh is rate limited and nothing is cached", async () => {
    refuseRefreshWith(rateLimitedError(), {});

    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "Usage is rate limited",
    });
  });

  it("falls back to usage/read when refresh fails transiently", async () => {
    refuseRefreshWith(failedError("transient"), { usage: reading(66, 1000) });

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(66);
    expect(fake.retire).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
  });

  it("falls back to the remembered reading when refresh fails terminally", async () => {
    museUsageSeen(reading(66, 1000));
    refuseRefreshWith(failedError("terminal"), {});

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(66);
  });

  it("says usage couldn't be read when a transient refresh failure leaves nothing cached", async () => {
    refuseRefreshWith(failedError("transient"), {});

    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "Couldn't read usage",
    });
  });

  it("falls back to usage/read on an unlisted refusal kind", async () => {
    refuseRefreshWith(
      new MuseRequestError(-32090, "overloaded", "overloaded", {}, "usage/refresh"),
      { usage: reading(66, 1000) },
    );

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(66);
    expect(fake.retire).not.toHaveBeenCalled();
    expect(fake.close).not.toHaveBeenCalled();
  });

  it("keeps the remembered reading when the connection fails unexpectedly", async () => {
    museUsageSeen(reading(70, 1000));
    fake.request.mockRejectedValue(new Error("spawn muse ENOENT"));

    const usage = await readMuseUsage();

    expect(usage.windows[0]?.usedPercent).toBe(70);
  });

  it("says usage couldn't be read when the connection fails and nothing is remembered", async () => {
    fake.request.mockRejectedValue(new Error("spawn muse ENOENT"));

    await expect(readMuseUsage()).resolves.toEqual({
      provider: "muse",
      windows: [],
      message: "Couldn't read usage",
    });
  });
});
