import type { UsageProvider } from "./agents";
import type { CodexResetResult, ProviderUsage } from "./provider-usage";

/** Limits read on a paired computer: those its agent has in the thread. */
export interface UsageThere {
  computerId: string;
  /** The thread here; a new one's limits are those of the account in use there. */
  chatId?: string;
}

/** Reading the plan limits, and spending a saved reset of one. */
export interface ProviderUsageApi {
  /**
   * `force` skips the cached reading, for an explicit refresh; `account` is
   * the usual sign-in when left out. With `there`, a paired computer reads
   * them, for the account the thread runs on there.
   */
  providerUsage(
    provider: UsageProvider,
    force?: boolean,
    account?: string,
    there?: UsageThere,
  ): Promise<ProviderUsage>;
  /**
   * Spends one of a Codex account's saved resets, `creditId` or the next one
   * Codex picks. Retrying the same attempt sends the same `attempt` id, so it
   * can't spend two.
   */
  redeemCodexReset(
    account: string,
    creditId: string | null,
    attempt: string,
  ): Promise<CodexResetResult>;
}
