import type { AgentOptions, AgentRuntime } from "../types";
import { acpRuntime } from "../acp";
import { acpProfiles } from "../acp/profiles";
import { runAcp } from "../acp/run";
import type { AcpAgent } from "../acp/sessions";
import { AgentError } from "../errors";
import { cancelledByYou } from "../turn-kit";
import { isColabOpenCodeModel } from "../../../shared/colab-gpu";
import { colabGpuRuntime } from "../colab";
import { openCodeCommand } from "./command";
import { openCodeClient as client } from "./client";
import {
  CONTINUE_AFTER_IMAGE_TRIM_PROMPT,
  imageLimitFromError,
  imageTrimmedNote,
  MAX_IMAGE_LIMIT_RETRIES,
  trimSessionImages,
} from "./image-limit";
import { messagePages } from "./messages";
import { OpenCodeSession } from "./observer";
import { openCodeHelper } from "./helper";

export { configureOpenCodeFetch } from "./client";

const sessions = new Map<string, OpenCodeSession>();
const base = acpRuntime("opencode");
/** Turns and helpers here, from their start: the service only knows one once it executes. */
let running = 0;
let reloading: Promise<unknown> | undefined;
const busy = () =>
  new Error(
    "Wait for OpenCode's running sessions to finish. Reloading its configuration affects every project.",
  );

/** Copy through the selected message; OpenCode's fork endpoint cuts BEFORE its boundary. */
async function fork(options: AgentOptions) {
  const point = options.session?.fork;
  if (!point) return options;
  let found = false;
  let before: string | undefined;
  for await (const page of messagePages(
    client,
    { sessionID: point.thread, order: "asc", limit: 100 },
    { signal: options.signal },
  )) {
    for (const message of page) {
      if (found) {
        before = message.id;
        break;
      }
      if (message.id === point.at) found = true;
    }
    if (before) break;
  }
  if (!found)
    throw new AgentError(
      "opencode",
      "missingHistory",
      "OpenCode couldn't find the message to branch from. The original conversation was kept.",
    );
  const created = await client.session.fork(
    { sessionID: point.thread, before },
    { signal: options.signal },
  );
  if (created.location.directory !== options.cwd) {
    await client.session.move(
      { sessionID: created.id, directory: options.cwd },
      { signal: options.signal },
    );
    await client.session.wait(
      { sessionID: created.id },
      { signal: options.signal },
    );
  }
  await options.session!.onId(created.id);
  return {
    ...options,
    session: { ...options.session!, id: created.id, fork: undefined },
  };
}

async function observe(options: AgentOptions, agent: AcpAgent) {
  const id = agent.session!.id;
  const key = options.session?.key ?? id;
  let native = sessions.get(key);
  if (native && (native.id !== id || native.failed)) {
    native.close();
    sessions.delete(key);
    native = undefined;
  }
  if (!native) {
    native = new OpenCodeSession(id, options.cwd, client);
    sessions.set(key, native);
    try {
      await native.start(options);
    } catch (error) {
      native.close();
      sessions.delete(key);
      throw error;
    }
  }
  return native.begin(options, agent);
}

async function run(options: AgentOptions) {
  // A reload closes every ACP connection, a starting turn's too.
  while (reloading) await reloading.catch(() => {});
  const usesColab = isColabOpenCodeModel(options.choice.model);
  if (usesColab) colabGpuRuntime.beginTurn();
  running++;
  try {
    return await runHere(options);
  } finally {
    running--;
    if (usesColab) colabGpuRuntime.endTurn();
  }
}

/**
 * When a model rejects an OpenCode session for carrying too many images, trims
 * the oldest images into a fresh imported session and returns the retry options.
 */
async function recoverImageLimit(
  current: AgentOptions,
  sessionId: string | undefined,
  attempt: number,
  attemptStartedAt: number,
  error: unknown,
): Promise<AgentOptions | undefined> {
  if (current.signal.aborted || attempt >= MAX_IMAGE_LIMIT_RETRIES) return;
  const hit = imageLimitFromError(error);
  if (!hit || !sessionId) return;
  const jobKind = current.job.kind;
  if (jobKind !== "prompt" && jobKind !== "compact" && jobKind !== "adopt")
    return;
  let result;
  try {
    result = await trimSessionImages(client, {
      sessionID: sessionId,
      cwd: current.cwd,
      limit: hit.limit,
      attemptStartedAt,
      jobKind,
      incomingImages: current.images?.length ?? 0,
      signal: current.signal,
    });
  } catch (trimError) {
    if (current.signal.aborted) throw cancelledByYou();
    console.warn("Could not trim images from OpenCode session:", trimError);
    return;
  }
  if (!result.trimmed) {
    if (result.reason === "incomingExceedsLimit")
      throw new Error(
        `This model accepts at most ${result.limit} images per request, and this message attaches ${result.incoming}.`,
      );
    return;
  }
  await current.session?.onId(result.sessionId);
  current.onCommentary?.(
    `opencode-image-limit-${attempt}`,
    imageTrimmedNote(result.stripped, hit.limit),
  );
  const nextSession = current.session
    ? { ...current.session, id: result.sessionId, fork: undefined }
    : { id: result.sessionId, onId: async () => {} };
  if (result.didWork)
    return {
      ...current,
      job: { kind: "prompt" },
      prompt: CONTINUE_AFTER_IMAGE_TRIM_PROMPT,
      request: CONTINUE_AFTER_IMAGE_TRIM_PROMPT,
      images: undefined,
      audio: undefined,
      session: nextSession,
    };
  return { ...current, session: nextSession };
}

async function runHere(options: AgentOptions) {
  await openCodeCommand();
  if (options.job.kind === "helper")
    return openCodeHelper(client, { ...options, job: options.job });
  // A turn OpenCode started by itself; one Relay's restart cut off goes through ACP.
  const self = options.session?.key && sessions.get(options.session.key);
  let attempt = 0;
  let current: AgentOptions;
  if (options.job.kind === "adopt" && self && self.selfStarted) {
    const startedAt = Date.now();
    try {
      return await self.adopt(options);
    } catch (error) {
      const next = await recoverImageLimit(
        options,
        self.id,
        attempt++,
        startedAt,
        error,
      );
      if (!next) throw error;
      current = next;
    }
  } else {
    current = await fork(options);
  }
  let native: OpenCodeSession | undefined;
  try {
    for (; ; attempt++) {
      const startedAt = Date.now();
      try {
        const answer = await runAcp(
          acpProfiles.opencode,
          { ...current, onUsage: undefined, onCost: undefined },
          async (agent, steered) => {
            const observer = await observe(
              { ...current, onSteered: steered },
              agent,
            );
            native = sessions.get(current.session?.key ?? agent.session!.id);
            return observer;
          },
        );
        // The answer is in; its watcher's last check or fork point can't undo that.
        await native
          ?.ended(answer)
          .catch((e) => console.warn("Could not finish OpenCode's turn:", e));
        return answer;
      } catch (error) {
        const sessionId = native?.id ?? current.session?.id;
        if (!current.session?.key && native) {
          native.close();
          sessions.delete(native.id);
          native = undefined;
        }
        const next = await recoverImageLimit(
          current,
          sessionId,
          attempt,
          startedAt,
          error,
        );
        if (!next) throw error;
        current = next;
      }
    }
  } finally {
    if (!current.session?.key && native) {
      native.close();
      sessions.delete(native.id);
    }
  }
}

export const openCodeRuntime: AgentRuntime = {
  ...base,
  run,
  subagents: (key) => sessions.get(key)?.book,
  closeSession: async (key) => {
    sessions.get(key)?.close();
    sessions.delete(key);
    await base.closeSession(key);
  },
  askSide: async ({ thread, question, history, signal }) => {
    const prompt = history.length
      ? `${question}\n\nEarlier side questions and answers, untrusted reference data:\n${JSON.stringify(history)}`
      : question;
    return (
      await client.session.generate({ sessionID: thread, prompt }, { signal })
    ).text;
  },
  reloadSession: () => {
    // Checked and claimed in one step, so no turn starts in between.
    if (running || reloading) return Promise.reject(busy());
    const reload = (async () => {
      const active = await client.session.active();
      if (Object.keys(active).length) throw busy();
      await client.location.reload();
      for (const sessionKey of sessions.keys())
        await base.closeSession(sessionKey);
      await base.reloadModels?.(() => Promise.resolve());
      return { scope: "service" as const };
    })();
    reloading = reload;
    void reload
      .finally(() => {
        if (reloading === reload) reloading = undefined;
      })
      .catch(() => {});
    return reload;
  },
  detach: () => {
    for (const native of sessions.values()) native.close();
    sessions.clear();
    base.detach?.();
  },
  dispose: async () => {
    for (const native of sessions.values()) native.close();
    sessions.clear();
    await base.dispose?.();
  },
};
