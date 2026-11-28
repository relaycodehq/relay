import { shell } from "electron";
import { codexInVsCodeUrl } from "../../shared/terminal-sessions";
import { idSchema } from "../../shared/validation";
import { takes, type ApiContext } from "./context";

/** A thread's agent conversation, opened in the agent's own editor extension. */
export function agentAppHandlers(ctx: ApiContext) {
  const { projectChats } = ctx;
  return {
    openThreadInVsCode: takes([idSchema], async (id) => {
      // VS Code could show the thread but not carry it on while Relay holds it.
      const codexThread = await projectChats.sessionControls.handOverCodex(id);
      await shell.openExternal(codexInVsCodeUrl(codexThread));
    }),
    catchUpFromVsCode: takes([idSchema], (id) =>
      projectChats.sessionControls.catchUpFromVsCode(id),
    ),
  };
}
