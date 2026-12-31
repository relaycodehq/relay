import type { ProviderUsage, UsageWindow } from "../../../shared/provider-usage";
import { SESSION_MS, WEEK_MS } from "../../../shared/provider-usage";
import { withTimeout } from "../../util/timeout";
import { isRecord } from "../../../shared/records";
import { withCatalog } from "./catalog";
import { MuseRequestError } from "./connection";
import {
  subscriptionUsageSchema,
  usageRefreshResultSchema,
  type MuseSubscriptionUsage,
} from "./protocol";
import type { MuseAgent } from "./sessions";

/**
 * The newest limits Muse reported, from a turn's `usage/changed` or a
 * `usage/refresh` on the catalog host: whichever was observed last wins.
 */
let latest: MuseSubscriptionUsage | undefined;

/**
 * Bumped whenever `latest` is dropped for a changed sign-in. A read or turn
 * started before the drop carries the old generation, so its late answer or
 * notification can't put the old account's limits back.
 */
let generation = 0;

/** Bumped whenever a turn reports a newer reading, so cached polls can pick it up. */
let seenRevision = 0;

const REFRESH_TIMEOUT_MS = 15_000;
const REFRESH_TIMEOUT_MESSAGE = "Muse usage refresh timed out";

/** The current sign-in generation, stamped onto newly started Muse processes. */
export function museUsageGeneration() {
  return generation;
}

/** Monotonic count of turn-observed readings, for cache freshness checks. */
export function museSeenRevision() {
  return seenRevision;
}

/** A newer turn reading than `afterRevision`, if one has arrived since. */
export function museTurnUsage(
  afterRevision: number,
): { revision: number; usage: ProviderUsage } | undefined {
  if (!latest || seenRevision <= afterRevision) return undefined;
  return { revision: seenRevision, usage: withWindows(latest) };
}

/** Drops the remembered reading, e.g. after signing in as someone else. */
export function clearMuseUsage() {
  latest = undefined;
  generation++;
}

/** A `usage/changed` a turn heard, ignored if its process predates a sign-in change. */
export function museUsageSeen(raw: unknown, atGeneration = generation) {
  const usage = parseUsage(raw);
  if (usage && remember(usage, atGeneration)) seenRevision++;
}

const newer = (a: MuseSubscriptionUsage, b: MuseSubscriptionUsage) =>
  (a.observedAtMs ?? 0) >= (b.observedAtMs ?? 0);

const percent = (value: number) => Math.min(100, Math.max(0, value));

export function museWindows(usage: MuseSubscriptionUsage): UsageWindow[] {
  const { window, weekly } = usage;
  return [
    {
      kind: "session",
      usedPercent: percent(window.usedPercent),
      resetsAt: window.resetsAtMs,
      periodMs: window.windowDurationMins ? window.windowDurationMins * 60_000 : SESSION_MS,
    },
    ...(weekly
      ? [
          {
            kind: "weekly" as const,
            usedPercent: percent(weekly.usedPercent),
            resetsAt: weekly.resetsAtMs,
            periodMs: WEEK_MS,
          },
        ]
      : []),
  ];
}

const withWindows = (usage: MuseSubscriptionUsage): ProviderUsage => ({
  provider: "muse",
  windows: museWindows(usage),
  message: null,
});

const empty = (message: string): ProviderUsage => ({
  provider: "muse",
  windows: [],
  message,
});

/**
 * Drops `latest` and bumps the generation, but only while the sign-in the
 * refused read came from is still the current one: a late refusal from an
 * older generation mustn't wipe a newer sign-in's reading.
 */
function dropLatestIfCurrent(atGeneration: number) {
  if (atGeneration !== generation) return;
  latest = undefined;
  generation++;
}

/** Drops the refused sign-in's reading, optionally retires its host, and says so. */
function refusedUsage(
  retire: () => void,
  atGeneration: number,
  message: string,
  retiresHost = true,
): ProviderUsage {
  dropLatestIfCurrent(atGeneration);
  if (retiresHost) retire();
  return empty(message);
}

/** Parses a reading Muse sent, without remembering it. */
function parseUsage(raw: unknown): MuseSubscriptionUsage | undefined {
  const usage = subscriptionUsageSchema.safeParse(raw);
  return usage.success ? usage.data : undefined;
}

/** Remembers `usage` when it is still this sign-in's and no newer reading is known. */
function remember(usage: MuseSubscriptionUsage, atGeneration: number) {
  const stillCurrent = atGeneration === generation;
  if (!stillCurrent || (latest && !newer(usage, latest))) return false;
  latest = usage;
  return true;
}

/** Remembers a raw reading when allowed, and hands back what was parsed. */
function rememberRaw(
  raw: unknown,
  atGeneration: number,
): MuseSubscriptionUsage | undefined {
  const usage = parseUsage(raw);
  if (usage) remember(usage, atGeneration);
  return usage;
}

/**
 * The reading to show: the remembered one. A read from an older generation
 * shows only what the current sign-in has since remembered — never the
 * fresh reading it asked the old account for.
 */
function bestReading(
  fresh: MuseSubscriptionUsage | undefined,
  atGeneration: number,
): MuseSubscriptionUsage | undefined {
  if (atGeneration === generation) return latest ?? fresh;
  return latest;
}

/** Reads the catalog host's cached observation, as older Muse versions only offer. */
async function readViaUsageRead(
  agent: MuseAgent,
  retire: () => void,
  atGeneration: number,
  emptyMessage: string,
): Promise<ProviderUsage> {
  let raw: unknown;
  try {
    raw = await agent.connection.request("usage/read", {});
  } catch (error) {
    if (error instanceof MuseRequestError && error.kind === "authRequired")
      return refusedUsage(retire, atGeneration, "Sign in with muse");
    throw error;
  }
  const result = usageRefreshResultSchema.safeParse(raw);
  const fresh = result.success ? rememberRaw(result.data.usage, atGeneration) : undefined;
  const best = bestReading(fresh, atGeneration);
  return best ? withWindows(best) : empty(emptyMessage);
}

/** Shows a `usage/refresh` answer: its windows, or why there are none. */
function usageFromRefresh(raw: unknown, atGeneration: number): ProviderUsage {
  const result = usageRefreshResultSchema.safeParse(raw);
  if (!result.success) return latest ? withWindows(latest) : empty("Couldn't read usage");
  const fresh = rememberRaw(result.data.usage, atGeneration);
  if (fresh) {
    const best = bestReading(fresh, atGeneration);
    return best ? withWindows(best) : empty("Couldn't read usage");
  }
  if (result.data.subscriptionActive === false) {
    dropLatestIfCurrent(atGeneration);
    return empty("No active Muse subscription");
  }
  if (result.data.subscriptionActive === true) {
    return latest ? withWindows(latest) : empty("No usage limits reported");
  }
  return latest ? withWindows(latest) : empty("Couldn't read usage");
}

/** The documented reason inside a `usageRefreshFailed` refusal, when Muse gave one. */
function failureKindOf(error: MuseRequestError) {
  return isRecord(error.data) && typeof error.data.failureKind === "string"
    ? error.data.failureKind
    : undefined;
}

/**
 * What a sign-in refusal of `usage/refresh` leaves to say, when the refusal
 * itself says the sign-in is gone: no Meta-account login at all, a rejected
 * credential, or a subscription Muse no longer honors. `undefined` when the
 * refusal is anything else and the cached reading is worth asking instead.
 * A payment refusal only drops the reading; the others retire the host too, so
 * its stale sign-in is never asked again.
 */
function refreshRefusal(error: MuseRequestError) {
  if (error.kind === "usageRefreshUnavailable")
    return { message: "Muse limits need a Meta account sign-in", retiresHost: true };
  if (error.kind === "authRequired")
    return { message: "Sign in with muse", retiresHost: true };
  if (error.kind !== "usageRefreshFailed") return undefined;
  if (failureKindOf(error) === "credential_rejected")
    return { message: "Sign in with muse again", retiresHost: true };
  if (failureKindOf(error) === "payment_subscription_required")
    return { message: "No active Muse subscription", retiresHost: false };
  return undefined;
}

/** What a refused `usage/refresh` leaves to say when nothing is cached. */
function refreshFailureMessage(error: MuseRequestError) {
  if (error.kind === "usageRefreshRateLimited") return "Usage is rate limited";
  const methodMissing =
    error.kind === "methodNotFound" ||
    error.kind === "experimentalRequired" ||
    error.code === -32601;
  if (methodMissing) return "Shows after the first Muse answer";
  return "Couldn't read usage";
}

/** Asks the cached reading after `usage/refresh` was refused, keeping its reason. */
async function fallbackAfterRefreshFailure(
  agent: MuseAgent,
  retire: () => void,
  atGeneration: number,
  error: MuseRequestError,
): Promise<ProviderUsage> {
  const message = refreshFailureMessage(error);
  try {
    return await readViaUsageRead(agent, retire, atGeneration, message);
  } catch {
    return latest ? withWindows(latest) : empty(message);
  }
}

/** Whether `error` is the refresh timeout above, not a refusal from Muse. */
function refreshTimedOut(error: unknown) {
  return error instanceof Error && error.message === REFRESH_TIMEOUT_MESSAGE;
}

/**
 * Reads usage on the catalog host: a fresh `usage/refresh` when it can, else
 * the cached reading. Refusals are read from Muse's own error kinds — never
 * from its wording — so a reworded message can't hide a sign-out.
 */
async function readOnCatalog(
  agent: MuseAgent,
  retire: () => void,
  atGeneration: number,
): Promise<ProviderUsage> {
  if (!agent.experimental)
    return readViaUsageRead(agent, retire, atGeneration, "Shows after the first Muse answer");
  let raw: unknown;
  try {
    raw = await withTimeout(
      agent.connection.request("usage/refresh", {}),
      REFRESH_TIMEOUT_MS,
      REFRESH_TIMEOUT_MESSAGE,
    );
  } catch (error) {
    if (refreshTimedOut(error)) {
      retire();
      return latest ? withWindows(latest) : empty("Couldn't read usage");
    }
    if (!(error instanceof MuseRequestError)) throw error;
    const refusal = refreshRefusal(error);
    if (refusal === undefined)
      return fallbackAfterRefreshFailure(agent, retire, atGeneration, error);
    return refusedUsage(retire, atGeneration, refusal.message, refusal.retiresHost);
  }
  return usageFromRefresh(raw, atGeneration);
}

/**
 * The plan's limits, for the usage ring. `usage/refresh` asks Muse for a
 * fresh reading (rate-bounded to once a minute per host); `usage/read` only
 * repeats what that host already saw.
 */
export async function readMuseUsage(): Promise<ProviderUsage> {
  const atGeneration = generation;
  try {
    return await withCatalog((agent, retire) => readOnCatalog(agent, retire, atGeneration));
  } catch {
    return latest ? withWindows(latest) : empty("Couldn't read usage");
  }
}
