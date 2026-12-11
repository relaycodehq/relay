import type { ProjectChat } from "../../shared/projects";
import {
  carriesVsCodeChat,
  sharedWithVsCode,
} from "../../shared/terminal-sessions";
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

/** The Claude conversation VS Code can open: only an original VS Code Claude chat. */
function claudeSessionForVsCode(chat: ProjectChat) {
  if (
    !carriesVsCodeChat(chat.fromTerminal) ||
    chat.fromTerminal?.provider !== "claude"
  )
    return undefined;
  return chat.sessions?.claude?.thread;
}

/** Whether Relay wrote any message after the thread came from or synced with VS Code. */
function relayWroteLatest(chat: ProjectChat) {
  const last = chat.messages.at(-1);
  if (!last) return false;
  if (last.writtenIn === "vscode") return false;
  return last.id !== chat.fromTerminal?.through;
}

export interface VsCodeHandOver {
  provider: "codex" | "claude";
  sessionId: string;
  folder: string;
  /** True when VS Code still has a stale Claude tab open after Relay wrote new turns. */
  needsReloadFirst?: boolean;
  /** Checks whether VS Code's Claude tab is still open after a reload. */
  isClaudeOpen?: () => Promise<boolean>;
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
    const newlyShared = !sharedWithVsCode(chat);
    if (newlyShared) chat.vsCodeSince = Date.now();
    if (!chat.openedInVsCode || !chat.vsCodeHeld || newlyShared) {
      chat.openedInVsCode = true;
      chat.vsCodeHeld = true;
      await core.storage.save(chat);
    }
    return codexThread;
  });
}

/** Hands either a Codex conversation or an original VS Code Claude chat over to VS Code. */
function handOverToVsCode(
  core: ChatCore,
  terminal: TerminalContinue,
  id: string,
): Promise<VsCodeHandOver> {
  return core.control(id, async () => {
    const answering = core.active.has(id) || core.active.hasSide(id);
    if (answering)
      throw new Error(
        "Wait for the current answer before opening the thread in VS Code.",
      );
    const chat = await core.storage.load(id);
    assertHere(chat);
    const folder =
      chat.worktree?.path ?? (await core.projects.root(chat.projectId));
    const claudeSession = claudeSessionForVsCode(chat);
    if (claudeSession) {
      await core.sessions.letGo(id, "claude");
      const staleOpen =
        relayWroteLatest(chat) &&
        (await terminal.isClaudeOpenInVsCode(claudeSession));
      if (!chat.vsCodeHeld) {
        chat.vsCodeHeld = true;
        await core.storage.save(chat);
      }
      return {
        provider: "claude",
        sessionId: claudeSession,
        folder,
        needsReloadFirst: staleOpen,
        isClaudeOpen: () => terminal.isClaudeOpenInVsCode(claudeSession),
      };
    }
    const codexThread = codexThreadForVsCode(chat);
    if (!codexThread)
      throw new Error("This thread has no VS Code conversation to open.");
    await core.sessions.letGo(id, "codex");
    const newlyShared = !sharedWithVsCode(chat);
    if (newlyShared) chat.vsCodeSince = Date.now();
    if (!chat.openedInVsCode || !chat.vsCodeHeld || newlyShared) {
      chat.openedInVsCode = true;
      chat.vsCodeHeld = true;
      await core.storage.save(chat);
    }
    return { provider: "codex", sessionId: codexThread, folder };
  });
}

/** Resolves the workspace folder and lock/tab check needed to reload VS Code for `id`. */
function vsCodeReloadTarget(
  core: ChatCore,
  terminal: TerminalContinue,
  id: string,
) {
  return core.control(id, async () => {
    const chat = await core.storage.load(id);
    assertHere(chat);
    const folder =
      chat.worktree?.path ?? (await core.projects.root(chat.projectId));
    const claudeSession = claudeSessionForVsCode(chat);
    return {
      folder,
      codexThread: claudeSession ? undefined : codexThreadForVsCode(chat),
      codexHomes: () => terminal.codexHomes(),
      ...(claudeSession
        ? {
            checkState: async () =>
              (await terminal.isClaudeOpenInVsCode(claudeSession))
                ? ("held" as const)
                : ("clear" as const),
          }
        : {}),
    };
  });
}

/** Clears the VS Code lock reminder once VS Code has reloaded and dropped its lock. */
function clearVsCodeHeld(core: ChatCore, id: string) {
  return core.control(id, async () => {
    const chat = await core.storage.load(id);
    if (!chat.vsCodeHeld) return;
    delete chat.vsCodeHeld;
    await core.storage.save(chat);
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
  handOverToVsCode: (id: string) => handOverToVsCode(core, terminal, id),
  /** Brings in the turns written in VS Code on the thread's conversation. */
  catchUpFromVsCode: (id: string) => terminal.catchUpFromVsCode(id),
  vsCodeReloadTarget: (id: string) => vsCodeReloadTarget(core, terminal, id),
  clearVsCodeHeld: (id: string) => clearVsCodeHeld(core, id),
});
