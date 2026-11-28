import type { ChatMessage, ProjectChat } from "../../shared/projects";
import { vsCodeCodexChat } from "../../shared/terminal-sessions";
import type { TerminalSessions } from "../terminal-sessions";
import { codexTurns, type CodexTurn } from "../terminal-sessions/codex";
import type { ChatCore } from "./core";
import { sessionFor } from "./sessions";

/** The Codex turns the thread already holds, by the agent's own ids. */
function knownTurns(chat: ProjectChat) {
  return new Set(
    chat.messages.flatMap((m) => [
      ...(m.agentTurn ? [m.agentTurn] : []),
      // Where a copy was cut: the last turn of the chat it brought over.
      ...(m.forkPoint ? [m.forkPoint.at] : []),
    ]),
  );
}

/**
 * The turns in a Codex conversation the thread hasn't got: those after the
 * last one it knows. A copy of an older Codex chat starts with that chat's
 * turns, copied with the time of the copy; turns from before the thread
 * began are the chat it brought over.
 */
function newTurns(turns: CodexTurn[], chat: ProjectChat) {
  const known = knownTurns(chat);
  let after = 0;
  turns.forEach((turn, i) => {
    if (known.has(turn.id)) after = i + 1;
  });
  return turns
    .slice(after)
    .filter((turn) => turn.startedAt > chat.created && !known.has(turn.id));
}

/**
 * Catch-up for a caller that already holds the thread's control lock.
 * Skips threads that are answering, away on another computer, or copies
 * where Relay has not yet recorded a turn of its own (so pre-fork copied
 * turns cannot be re-imported as VS Code turns).
 */
export async function catchUpFromVsCodeHeld(
  core: ChatCore,
  sessions: TerminalSessions,
  id: string,
) {
  if (core.active.has(id) || core.active.hasSide(id)) return 0;
  const chat = await core.storage.load(id);
  if (chat.sentTo) return 0;
  const from = chat.fromTerminal;
  const fromVsCode = !!from && vsCodeCodexChat(from);
  const codexThread = chat.sessions?.codex?.thread;
  if (!codexThread || (!fromVsCode && !chat.openedInVsCode)) return 0;
  const isCopy = fromVsCode && from.how !== "resumed";
  const hasOwnTurn = chat.messages.some((m) => !!m.agentTurn);
  if (isCopy && !hasOwnTurn) return 0;
  const file = await sessions.codexThreadFile(codexThread);
  if (!file) return 0;
  const outside = newTurns(await codexTurns(file, codexThread), chat);
  const added: ChatMessage[] = outside.flatMap((turn) =>
    turn.messages.map((m) => ({
      ...m,
      agentTurn: turn.id,
      writtenIn: "vscode" as const,
    })),
  );
  const last = added.at(-1);
  if (!last) return 0;
  chat.messages.push(...added);
  // Codex wrote these itself, so it has heard them; other agents haven't.
  sessionFor(chat, "codex").through = last.id;
  chat.updated = Math.max(chat.updated, last.ended ?? last.created);
  await core.storage.save(chat);
  for (const message of added)
    core.emit({ chatId: id, message: structuredClone(message) });
  return added.length;
}

/**
 * Brings into a thread that carries on a VS Code Codex chat the turns
 * written in VS Code on its Codex conversation since the thread began, so
 * the thread shows what its agent already knows. Nothing while Relay is
 * answering: Codex then holds the conversation for Relay alone. Answers how
 * many messages came in.
 */
export function catchUpFromVsCode(
  core: ChatCore,
  sessions: TerminalSessions,
  id: string,
) {
  return core.control(id, () => catchUpFromVsCodeHeld(core, sessions, id));
}
