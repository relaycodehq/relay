import { homedir } from "node:os";
import type { ProjectChat } from "../../shared/projects";
import { runAccount } from "../agents/accounts";
import { CodexRequestError } from "../agents/codex/codex-transport";
import { withAppServer } from "../agents/provider-commands";

/**
 * The Codex conversation Relay started for the thread, which VS Code and the
 * Codex app list too. Not a VS Code chat the thread carries on itself: that
 * one is the user's, there as much as here.
 */
export function relaysCodexThread(chat: ProjectChat) {
  const thread = chat.sessions?.codex?.thread;
  if (!thread || thread === chat.fromTerminal?.session) return undefined;
  return thread;
}

/**
 * Asks Codex to do `method` to the thread's conversation, on the account it
 * runs. An active writer must let go before Relay can change the archive.
 */
async function askCodex(chat: ProjectChat, method: string, task: string) {
  const threadId = relaysCodexThread(chat);
  if (!threadId) return;
  try {
    const { env } = await runAccount("codex", chat.accounts?.codex);
    await withAppServer(
      homedir(),
      task,
      (wire) => wire.request(method, { threadId }),
      { env },
    );
  } catch (error) {
    if (
      error instanceof CodexRequestError &&
      /^thread [\w-]+ already has an active writer\b/i.test(error.errorMessage)
    )
      throw new Error(
        "Another app has this Codex conversation open. Reload the VS Code window or close the conversation in the Codex app, then try again.",
        { cause: error },
      );
    console.warn(`Codex couldn't run ${method}:`, error);
  }
}

/**
 * Archives the thread's Codex conversation along with it, or brings it back,
 * so VS Code and the Codex app list what Relay does. A run brings an archived
 * one back, and its end archives it again.
 */
export const archiveCodexThread = (chat: ProjectChat, archived: boolean) =>
  archived
    ? askCodex(chat, "thread/archive", "archiving its conversation")
    : askCodex(chat, "thread/unarchive", "bringing back its conversation");
