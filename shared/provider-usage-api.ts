import type { UsageProvider } from "./agents";
import type { CodexResetResult, ProviderUsage } from "./provider-usage";

/** Reading the plan limits, and spending a saved reset of one. */
export interface ProviderUsageApi {
  /**
   * `force` skips the cached reading, for an explicit refresh; `account` is
   * the usual sign-in when left out. With `computerId`, the limits of that
   * paired computer's usual sign-in.
   */
  providerUsage(
    provider: UsageProvider,
    force?: boolean,
    account?: string,
    computerId?: string,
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
