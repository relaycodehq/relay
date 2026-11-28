import type { ProjectChat } from "../../shared/projects";
import type { ChatCore } from "./core";
import { assertHere } from "./handoff";
import { reloadSessions } from "./session-reload";
import type { TerminalContinue } from "./terminal-continue";

/**
 * The Codex conversation VS Code opens for the thread: its own, once Codex
 * has created one (for an original VS Code chat, that is set on creation; a
 * copy gets its own after its first answer here).
 */
function codexThreadForVsCode(chat: ProjectChat) {
  return chat.sessions?.codex?.thread;
}

/**
 * Ends the thread's Codex process, so VS Code's Codex panel can carry on its
 * Codex thread: Codex lets one program at a time write to a thread. The next
 * turn here resumes it. Refused while an answer runs, which it would cut off.
 * Answers the Codex thread's id.
 */
function handOverCodex(core: ChatCore, id: string) {
  return core.control(id, async () => {
    const answering = core.active.has(id) || core.active.hasSide(id);
    if (answering)
      throw new Error(
        "Wait for the current answer before opening the thread in VS Code.",
      );
    const chat = await core.storage.load(id);
    assertHere(chat);
    const codexThread = codexThreadForVsCode(chat);
    if (!codexThread)
      throw new Error("This thread has no Codex conversation to open.");
    await core.sessions.letGo(id, "codex");
    if (!chat.openedInVsCode) {
      chat.openedInVsCode = true;
      await core.storage.save(chat);
    }
    return codexThread;
  });
}

/** What a thread's controls do to its agent sessions. */
export const sessionControls = (
  core: ChatCore,
  terminal: TerminalContinue,
) => ({
  /** Restarts the thread's agent on its conversation, to load what changed on disk since. */
  reload: (id: string) => reloadSessions(core, id),
  handOverCodex: (id: string) => handOverCodex(core, id),
  /** Brings in the turns written in VS Code on the thread's Codex conversation. */
  catchUpFromVsCode: (id: string) => terminal.catchUpFromVsCode(id),
});
