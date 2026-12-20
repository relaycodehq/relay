// Signs an Antigravity profile in with `agy acp --login`, which has the user
// paste back the code Google's page shows. Its sign-in over ACP goes through a
// page of the CLI's own, which stays blank since 1.6.0.
import type { ChildProcess } from "node:child_process";
import { spawnExecutable } from "../../platform/executables";
import { terminate } from "../../platform/terminate";
import { antigravityHome } from "./account";
import { antigravityCommand } from "./command";
import { ensureAntigravity } from "./install";

/** Long enough to find the right browser window and pick an organisation. */
const TIMEOUT = 10 * 60_000;

export interface CodeLogin {
  done: Promise<void>;
  /** Google's page, which the CLI opens itself, once it waits for the code. */
  codePage: Promise<string>;
  cancel(): void;
  /** Hands the CLI the code Google's page showed after signing in. */
  enterCode(code: string): void;
}

/** The Google link the CLI prints, once the whole line is in. */
const googleLink = (output: string) =>
  /https:\/\/accounts\.google\.com\/\S+(?=\s)/.exec(output)?.[0];

export function startCodeLogin(env: Record<string, string>): CodeLogin {
  const stopped = new AbortController();
  let child: ChildProcess | undefined;
  let showPage: (page: string) => void;
  const codePage = new Promise<string>((resolve) => (showPage = resolve));

  async function run() {
    // Downloads the CLI when it isn't here yet, which can also be cancelled.
    const cli = await ensureAntigravity();
    if (stopped.signal.aborted) throw new Error("Sign-in cancelled.");
    const line = antigravityCommand(cli, antigravityHome(env));
    child = spawnExecutable(line.command, [...line.args, "--login"], {
      env: { ...env, ...line.env },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    await finished(child, stopped.signal, (page) => showPage(page));
  }

  return {
    done: run(),
    codePage,
    cancel() {
      stopped.abort();
      if (child) terminate(child);
    },
    enterCode: (code) => void child?.stdin?.write(`${code.trim()}\n`),
  };
}

/** Waits for the CLI to exit, telling `onPage` of Google's link on the way. */
function finished(
  child: ChildProcess,
  cancelled: AbortSignal,
  onPage: (page: string) => void,
) {
  let output = "",
    timedOut = false;
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-8000);
    const page = googleLink(output);
    if (page) onPage(page);
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  // A code entered as the CLI exits has nowhere to go; its exit says why.
  child.stdin?.on("error", () => {});
  const timer = setTimeout(() => {
    timedOut = true;
    terminate(child);
  }, TIMEOUT);

  return new Promise<void>((resolve, reject) => {
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    // "close", not "exit": what it said last may still be on its way.
    child.once("close", (code) => {
      clearTimeout(timer);
      if (cancelled.aborted) reject(new Error("Sign-in cancelled."));
      else if (timedOut)
        reject(new Error("Signing in to Antigravity didn't finish in time."));
      else if (code === 0) resolve();
      else reject(new Error(whyItFailed(output)));
    });
  });
}

function whyItFailed(output: string) {
  if (/invalid_grant|malformed auth code/i.test(output))
    return "Google didn't accept that code. Sign in again for a new one.";
  const said = /(?:couldn't log in|login cancelled): (.+)/.exec(output)?.[1];
  return said?.slice(0, 300) ?? "The sign-in didn't finish.";
}
