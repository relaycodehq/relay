import { usageProviders, type UsageProvider } from "../../../shared/agents";
import type { ProviderUsage } from "../../../shared/provider-usage";
import type { PickerAccount } from "./ModelPickerFooter";
import { useNow } from "../../lib/useNow";
import { useUsageReadings } from "./provider-usage";

/**
 * The picker's account-scoped readings; opening it observes the same cache as
 * the composer. For a project on a paired computer, the thread's there.
 */
export function usePickerUsage(
  open: boolean,
  account?: Pick<PickerAccount, "of" | "chatId">,
  computer?: { id: string },
) {
  const { readings } = useUsageReadings(
    usageProviders.map((provider) =>
      computer
        ? {
            provider,
            there: { computerId: computer.id, chatId: account?.chatId },
          }
        : { provider, account: account?.of(provider) },
    ),
    open,
  );
  const usage = Object.fromEntries(
    usageProviders.map((provider, i) => [provider, readings[i].data]),
  ) as Partial<Record<UsageProvider, ProviderUsage>>;
  const staleSince = Object.fromEntries(
    usageProviders.map((provider, i) => [provider, readings[i].staleSince]),
  ) as Partial<Record<UsageProvider, number>>;
  const now = useNow(20_000, open);
  return { usage, staleSince, now };
}
