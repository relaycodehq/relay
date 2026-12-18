import { z } from "zod";
import { accountIdSchema } from "../../shared/agent-accounts";
import { usageProviderSchema } from "../../shared/agents";
import type { UsageThere } from "../../shared/provider-usage-api";
import { idSchema } from "../../shared/validation";
import { redeemCodexReset } from "../agents/codex/codex-resets";
import { readProviderUsage } from "../agents/provider-usage";
import {
  remoteProjects,
  takes,
  type ApiContext,
  type Handlers,
} from "./context";

const thereSchema = z.object({
  computerId: idSchema,
  chatId: idSchema.optional(),
});

/** What the computer knows the thread by; nothing before its first message went there. */
function threadThere(
  { store }: Pick<ApiContext, "store">,
  { computerId, chatId }: UsageThere,
) {
  const chat = store.get().chats?.find((c) => c.id === chatId);
  const isThere = chat?.sentTo?.computerId === computerId;
  return isThere ? chat.sentTo?.id : undefined;
}

/** Each agent's plan limits, and spending a saved reset of one. */
export function providerUsageHandlers(ctx: ApiContext) {
  return {
    providerUsage: takes(
      [
        usageProviderSchema,
        z.boolean().optional(),
        accountIdSchema.optional(),
        thereSchema.optional(),
      ],
      (provider, force, account, there) =>
        // A project on a paired computer spends that computer's sign-in.
        there
          ? remoteProjects(ctx).providerUsage(
              there.computerId,
              provider,
              !!force,
              threadThere(ctx, there),
            )
          : readProviderUsage(provider, force, account),
    ),
    redeemCodexReset: takes(
      [accountIdSchema, z.string().min(1).max(200).nullable(), z.uuid()],
      (account, creditId, attempt) =>
        redeemCodexReset(account, creditId, attempt),
    ),
  } satisfies Handlers;
}
