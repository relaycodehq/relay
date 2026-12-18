import type { ReactNode } from "react";
import {
  agentName,
  reportsUsage,
  type AgentProvider,
  type UsageProvider,
} from "../../../shared/agents";
import type { Category, MessageProvider } from "./model-picker-catalog";
import { ModelReload, reloadsModels } from "./ModelReload";
import { NoUsageStrip, UsageStrip } from "./UsageStrip";
import type { usePickerUsage } from "./usePickerUsage";

export type PickerAccount = {
  /** The thread it's for, once it exists. */
  chatId?: string;
  of: (provider: UsageProvider) => string | undefined;
  footer: (
    provider: UsageProvider,
    now: number,
    container?: HTMLElement,
  ) => ReactNode;
};

/** For an agent that reports no limits; its own tab is kept for the reload button. */
function NoUsageNote({
  category,
  agent,
}: {
  category: Category;
  agent: AgentProvider;
}) {
  if (category === agent && reloadsModels(agent)) return null;
  return <NoUsageStrip name={agentName(agent)} />;
}

/** Under the list: the agent's usage, or how to reload its models. */
export function ModelPickerFooter({
  category,
  provider,
  computer,
  account,
  usage: { usage, staleSince, now },
  container,
}: {
  category: Category;
  /** The thread's agent. */
  provider: MessageProvider;
  computer?: { id: string; name: string };
  account?: PickerAccount;
  usage: ReturnType<typeof usePickerUsage>;
  container?: HTMLElement;
}) {
  // Favorites show the thread's agent, so every tab keeps the same footer.
  const footerAgent = category === "favorites" ? provider : category;
  // The accounts are this computer's; a paired one's threads run on its own.
  const accountHere = computer ? undefined : account;
  return (
    <>
      {category !== "favorites" &&
        category !== "message" &&
        reloadsModels(category) && (
          <ModelReload key={category} provider={category} computer={computer} />
        )}
      {reportsUsage(footerAgent) ? (
        (accountHere?.footer(footerAgent, now, container) ?? (
          <UsageStrip
            usage={usage[footerAgent]}
            staleSince={staleSince[footerAgent]}
            now={now}
            accountId={accountHere?.of(footerAgent)}
            accountName={
              computer && `${agentName(footerAgent)} · ${computer.name}`
            }
            container={container}
          />
        ))
      ) : footerAgent !== "message" ? (
        <NoUsageNote category={category} agent={footerAgent} />
      ) : null}
      {category === "message" && (
        <p className="model-picker-note">
          Send a message without running an agent.
        </p>
      )}
    </>
  );
}
