import { memo, useState } from "react";
import { ExternalLink } from "lucide-react";
import type { AgentProvider } from "../../../shared/agents";
import type { ChatSummary } from "../../../shared/projects";
import { errorMessage } from "../../../shared/error-message";
import { api } from "../../lib/api";
import { fileSetting } from "../../lib/settings-file";

/** Whether every Codex thread offers Open in VS Code above its composer; off unless asked for. Kept in settings.json. */
const codexLink = fileSetting<boolean>({
  path: ["threads", "openInVsCode"],
  parse: (saved) => saved === true,
  serialize: (on) => (on ? true : undefined),
});

export const useCodexVsCodeLink = codexLink.use;
export const setCodexVsCodeLink = codexLink.set;

/**
 * Opens the thread's Codex conversation in VS Code, letting go of it here
 * first. VS Code's chat list shows a new one only after a reload, but a link
 * opens it straight away.
 */
export function OpenInVsCode({
  chatId,
  icon = false,
}: {
  chatId: string;
  icon?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const open = () => {
    setFailed(undefined);
    api
      .openThreadInVsCode(chatId)
      .catch((e: unknown) => setFailed(errorMessage(e)));
  };
  return (
    <button type="button" className="text-button" title={failed} onClick={open}>
      {icon && <ExternalLink size={12} />}
      {failed ? "Couldn't open VS Code" : "Open in VS Code"}
    </button>
  );
}

/**
 * Open in VS Code at the right of the composer's row, on a Codex thread,
 * when Settings ask for it. Memoized: a streamed piece changes neither prop.
 */
export const ThreadVsCodeLink = memo(function ThreadVsCodeLink({
  chat,
  agent,
}: {
  chat?: Pick<ChatSummary, "id" | "hasCodexSession">;
  agent?: AgentProvider;
}) {
  const on = useCodexVsCodeLink();
  if (!on || !chat?.id || agent !== "codex" || !chat.hasCodexSession)
    return null;
  return (
    <span className="thread-vscode-link">
      <OpenInVsCode chatId={chat.id} icon />
    </span>
  );
});
