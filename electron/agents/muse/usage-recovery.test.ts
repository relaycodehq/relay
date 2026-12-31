import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Only `acquireMuse` is stood in for: it spawns the real `muse-serve.cjs`
 * fixture under plain Node, so the real `withCatalog`, connection and
 * `agent.close()` lifecycle run — and no fake-CLI shebang is involved.
 */
const fake = vi.hoisted(() => ({ spawns: 0, scenarioFile: "" }));

vi.mock("./sessions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./sessions")>();
  const { MuseConnection } = await import("./connection");
  return {
    ...actual,
    acquireMuse: async () => {
      fake.spawns++;
      const child = spawn(
        process.execPath,
        [resolve("tests/fixtures/muse-serve.cjs")],
        {
          cwd: process.cwd(),
          env: { ...process.env, RELAY_MUSE_SCENARIO_FILE: fake.scenarioFile },
          stdio: ["pipe", "pipe", "pipe"],
        },
      ) as unknown as ChildProcessWithoutNullStreams;
      const agent = new actual.MuseAgent(new MuseConnection(child), true);
      return agent.start(actual.initialize);
    },
  };
});

const { readProviderUsage, clearProviderUsage } = await import("../provider-usage");
const { closeCatalog, forgetMuseModels, museModels } = await import("./catalog");

const reading = (usedPercent: number, observedAtMs: number) => ({
  observedAtMs,
  window: { usedPercent, resetsAtMs: 2_000_000, windowDurationMins: 300 },
  weekly: { usedPercent: usedPercent + 5, resetsAtMs: 9_000_000 },
});

let root = "";
let scenarioFile = "";
const writeScenario = (scenario: Record<string, unknown>) =>
  writeFile(scenarioFile, JSON.stringify(scenario));

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "relay-muse-usage-recovery-"));
  scenarioFile = join(root, "scenario.json");
  fake.scenarioFile = scenarioFile;
});

beforeEach(async () => {
  fake.spawns = 0;
  clearProviderUsage("muse");
  forgetMuseModels();
  await closeCatalog();
});

afterEach(async () => {
  clearProviderUsage("muse");
  forgetMuseModels();
  await closeCatalog();
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("muse usage sign-in recovery through readProviderUsage", () => {
  it("recovers from a refused sign-in on a fresh process, and keeps the host after a non-auth refusal", async () => {
    await writeScenario({ subscription: reading(10, 1000) });
    const signedIn = await readProviderUsage("muse", true);
    expect(signedIn.windows).toMatchObject([
      { kind: "session", usedPercent: 10 },
      { kind: "weekly", usedPercent: 15 },
    ]);
    expect(signedIn.message).toBeNull();
    expect(fake.spawns).toBe(1);

    // The sign-in Muse holds is refused: cached limits go, and so does its process.
    await writeScenario({ signedOut: true });
    const refused = await readProviderUsage("muse", true);
    expect(refused).toMatchObject({
      provider: "muse",
      windows: [],
      message: "Muse limits need a Meta account sign-in",
    });
    expect(fake.spawns).toBe(1);

    // Signing in again in a terminal is picked up by the next read, no restart.
    await writeScenario({ subscription: reading(40, 2000) });
    const recovered = await readProviderUsage("muse", true);
    expect(recovered.windows[0]?.usedPercent).toBe(40);
    expect(recovered.message).toBeNull();
    expect(fake.spawns).toBe(2);

    // A rate-limited refresh falls back to the cached reading and keeps the host.
    await writeScenario({
      usageRefreshError: {
        code: -32080,
        kind: "usageRefreshRateLimited",
        message: "usage refresh rate limited",
        data: { retryAfterMs: 60_000, retryable: true },
      },
      subscription: reading(40, 2000),
    });
    const limited = await readProviderUsage("muse", true);
    expect(limited.windows[0]?.usedPercent).toBe(40);
    expect(fake.spawns).toBe(2);
  });

  it("retires the shared catalog host without aborting a concurrent model/list", async () => {
    await writeScenario({
      signedOut: true,
      modelListDelayMs: 60,
      models: [{ modelId: "muse-spark-1.3", displayLabel: "Muse Spark", isDefault: true }],
    });

    const [models, usage] = await Promise.all([
      museModels(),
      readProviderUsage("muse", true),
    ]);

    expect(models.map((m) => m.id)).toEqual(["muse-spark-1.3"]);
    expect(usage).toMatchObject({
      provider: "muse",
      windows: [],
      message: "Muse limits need a Meta account sign-in",
    });
    expect(fake.spawns).toBe(1);

    // The retired host was detached, so the next read starts a fresh process.
    await writeScenario({ subscription: reading(22, 3000) });
    const fresh = await readProviderUsage("muse", true);
    expect(fresh.windows[0]?.usedPercent).toBe(22);
    expect(fake.spawns).toBe(2);
  });
});
