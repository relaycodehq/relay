import { agentSession } from "../project-chats/sessions";
import { idSchema } from "../../shared/validation";
import { accountHome } from "../agents/accounts";
import { readSwarm } from "../agents/antigravity";
import { takes, optional, type ApiContext } from "./context";

export function swarmHandlers({ projectChats, agentAccounts }: ApiContext) {
  return {
    projectChatSwarm: takes(
      [idSchema, optional(idSchema)],
      async (id, parentId) => {
        const chat = await projectChats.get(id);
        const session = agentSession(chat, "antigravity", parentId).thread;
        if (!session) return null;
        const account = agentAccounts.resolve(
          "antigravity",
          chat.accounts?.antigravity,
        );
        return readSwarm(accountHome("antigravity", account), session);
      },
    ),
  };
}
