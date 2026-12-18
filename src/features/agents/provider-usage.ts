import { useEffect } from "react";
import {
  queryOptions,
  useQueries,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { UsageProvider } from "../../../shared/agents";
import { SYSTEM_ACCOUNT } from "../../../shared/agent-accounts";
import type { ProviderUsage } from "../../../shared/provider-usage";
import type { UsageThere } from "../../../shared/provider-usage-api";
import { api } from "../../lib/api";
import { everyWhileShown } from "../../lib/while-shown";

const REFRESH_MS = 60_000;

/**
 * Whose limits to read: one of this computer's accounts, or the one a thread
 * runs on at the paired computer its project lives on.
 */
export type UsageAccount = {
  provider: UsageProvider;
  account?: string;
  there?: UsageThere;
};

export const usageKey = (
  provider: UsageProvider,
  account = SYSTEM_ACCOUNT,
  there?: UsageThere,
) =>
  there
    ? (["provider-usage", provider, account, there] as const)
    : (["provider-usage", provider, account] as const);

/** The reading itself; `force` skips the cached one. */
const readUsage = (
  provider: UsageProvider,
  force: boolean,
  account: string,
  there?: UsageThere,
) =>
  there
    ? api.providerUsage(provider, force, account, there)
    : api.providerUsage(provider, force, account);

/** A redeemed reset wins over a poll that started before it. */
export async function putUsage(
  qc: QueryClient,
  provider: UsageProvider,
  account: string,
  usage: ProviderUsage,
) {
  await qc.cancelQueries({
    queryKey: usageKey(provider, account),
    exact: true,
  });
  qc.setQueryData(usageKey(provider, account), usage);
}

export const usageOptions = (
  provider: UsageProvider,
  account = SYSTEM_ACCOUNT,
  there?: UsageThere,
) =>
  queryOptions({
    queryKey: usageKey(provider, account, there),
    queryFn: () => readUsage(provider, false, account, there),
    staleTime: REFRESH_MS,
  });

/** Each observed account has one poll, shared by all its views in this window. */
const polling = new WeakMap<
  QueryClient,
  Map<string, { users: number; stop: () => void }>
>();

function follow(qc: QueryClient, { provider, account, there }: UsageAccount) {
  let accounts = polling.get(qc);
  if (!accounts) polling.set(qc, (accounts = new Map()));
  const key = JSON.stringify(usageKey(provider, account, there));
  let entry = accounts.get(key);
  if (!entry) {
    entry = {
      users: 0,
      stop: everyWhileShown(() => {
        void qc
          .query({
            ...usageOptions(provider, account, there),
            staleTime: 0,
          })
          .catch(() => {});
      }, REFRESH_MS),
    };
    accounts.set(key, entry);
  }
  entry.users++;
  return () => {
    if (--entry.users) return;
    entry.stop();
    accounts.delete(key);
  };
}

export function useUsageReadings(
  accounts: readonly UsageAccount[],
  enabled = true,
) {
  const qc = useQueryClient();
  const readings = useQueries({
    queries: accounts.map(({ provider, account, there }) => ({
      ...usageOptions(provider, account, there),
      enabled,
    })),
  });
  const key = JSON.stringify(
    accounts.map(({ provider, account, there }) =>
      usageKey(provider, account, there),
    ),
  );
  useEffect(() => {
    if (!enabled) return;
    const stops = accounts.map((account) => follow(qc, account));
    return () => stops.forEach((stop) => stop());
  }, [qc, key, enabled]);
  const refresh = async (
    provider: UsageProvider,
    account = SYSTEM_ACCOUNT,
    there?: UsageThere,
  ) => {
    // A force refresh must not join a cached reading already on its way back.
    await qc.cancelQueries({
      queryKey: usageKey(provider, account, there),
      exact: true,
    });
    return qc.query({
      ...usageOptions(provider, account, there),
      staleTime: 0,
      queryFn: () => readUsage(provider, true, account, there),
    });
  };
  const put = async (
    provider: UsageProvider,
    account: string,
    usage: ProviderUsage,
  ) => {
    await putUsage(qc, provider, account, usage);
  };
  return {
    readings: readings.map((reading, i) => ({
      ...reading,
      /** When the limits were read, once reading them again has failed. */
      staleSince:
        reading.isError && reading.data ? reading.dataUpdatedAt : undefined,
      data:
        reading.data ??
        (reading.isError
          ? ({
              provider: accounts[i].provider,
              windows: [],
              message: "Couldn’t read usage",
            } satisfies ProviderUsage)
          : undefined),
    })),
    refresh,
    put,
  };
}
