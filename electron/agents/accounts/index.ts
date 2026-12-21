// The agents' accounts: which exist and the one new threads start on. A
// usage limit never moves a thread to another account; switching is the
// user's call. Runtimes ask `runAccount` which account a run uses and the
// environment that signs it in.
import { randomUUID } from "node:crypto";
import {
  accountProviders,
  SYSTEM_ACCOUNT,
  threadAccount,
  type AccountProvider,
  type AgentAccountsState,
  type StoredAccount,
} from "../../../shared/agent-accounts";
import type { Store } from "../../app/store";
import { readIdentity } from "./identity";
import {
  accountEnv,
  prepareProfile,
  profileDir,
  removeProfile,
  usualHome,
} from "./profiles";
import { startSignIn, type SignIn } from "./sign-in";
import { usesGoogleSignIn } from "../antigravity";

export { setProfilesRoot } from "./profiles";

/** The saved accounts made whole. */
type Accounts = {
  accounts: StoredAccount[];
  inUse: Record<AccountProvider, string>;
};

/** A sign-in that's under way. */
type OpenSignIn = Omit<SignIn, "codePage"> & {
  provider: AccountProvider;
  id: string;
  label: string;
  /** The page whose code it waits for, once it does. */
  codePage?: string;
};

let current: AgentAccounts | undefined;

/**
 * The account a run uses, `pinned` while it exists, and the environment
 * that signs its CLI in. Without accounts set up, the CLI's usual sign-in.
 */
export async function runAccount(
  provider: AccountProvider,
  pinned?: string,
): Promise<{ id: string; env: Record<string, string> }> {
  const id = current?.resolve(provider, pinned) ?? SYSTEM_ACCOUNT;
  return { id, env: await signedInAs(provider, id) };
}

/** The environment that signs the CLI in as exactly this account. */
export async function signedInAs(provider: AccountProvider, id: string) {
  if (id !== SYSTEM_ACCOUNT) await prepareProfile(provider, id);
  return accountEnv(provider, id);
}

/** The account a thread runs `provider` on: `pinned` while it exists, else the one in use. */
export const accountFor = (provider: AccountProvider, pinned?: string) =>
  current?.resolve(provider, pinned) ?? SYSTEM_ACCOUNT;

export const accountLabel = (provider: AccountProvider, id: string) =>
  current?.label(provider, id) ?? "Default";

/**
 * Each saved account's config folder, each agent's usual sign-in first
 * whatever order the user put them in: other accounts' folders link back to
 * the usual one, and the first to claim a folder owns what is in it.
 */
export function accountHomes() {
  const accounts = [
    ...(current?.list() ??
      accountProviders.map((provider) => ({ provider, id: SYSTEM_ACCOUNT }))),
  ].sort(
    (a, b) => Number(b.id === SYSTEM_ACCOUNT) - Number(a.id === SYSTEM_ACCOUNT),
  );
  // Terminal import supports Claude and Codex only. Google accounts must not be scanned as Codex.
  return accounts
    .filter(
      (a): a is typeof a & { provider: "claude" | "codex" } =>
        a.provider !== "antigravity",
    )
    .map(({ provider, id }) => ({
      provider,
      account: id,
      home: accountHome(provider, id),
    }));
}

/** The config folder the CLI reads when run as this account. */
export const accountHome = (provider: AccountProvider, id: string) =>
  id === SYSTEM_ACCOUNT ? usualHome(provider) : profileDir(provider, id);

export class AgentAccounts {
  private signIn: OpenSignIn | null = null;
  private startingSignIn = false;
  private signInError: string | null = null;
  private signedIn: (provider: AccountProvider) => void = () => {};

  constructor(
    private store: Store,
    private send: (state: AgentAccountsState) => void,
  ) {
    current = this;
  }

  /** Saved accounts made whole: each agent's usual sign-in is always there. */
  private stored(saved = this.store.get().agentAccounts): Accounts {
    const accounts = [...(saved?.accounts ?? [])];
    for (const provider of accountProviders)
      if (
        !accounts.some(
          (a) => a.provider === provider && a.id === SYSTEM_ACCOUNT,
        )
      )
        accounts.unshift({ provider, id: SYSTEM_ACCOUNT, label: "Default" });
    const inUse: Record<AccountProvider, string> = {
      claude: SYSTEM_ACCOUNT,
      codex: SYSTEM_ACCOUNT,
      antigravity: SYSTEM_ACCOUNT,
    };
    for (const provider of accountProviders) {
      const id = saved?.inUse?.[provider];
      if (id && accounts.some((a) => a.provider === provider && a.id === id))
        inUse[provider] = id;
    }
    return { accounts, inUse };
  }

  private async save(change: (saved: Accounts) => void) {
    // Read in its turn, so a change saved meanwhile isn't written over.
    await this.store.update((s) => {
      const saved = this.stored(s.agentAccounts);
      change(saved);
      s.agentAccounts = saved;
    });
    await this.changed();
  }

  private async changed() {
    this.send(await this.state());
  }

  async state(): Promise<AgentAccountsState> {
    const { accounts, inUse } = this.stored();
    return {
      accounts: await Promise.all(
        accounts.map(async (account) => ({
          ...account,
          system: account.id === SYSTEM_ACCOUNT,
          ...(await readIdentity(account.provider, account.id).catch(() => ({
            signedIn: false,
          }))),
        })),
      ),
      inUse,
      signingIn: this.signIn && {
        provider: this.signIn.provider,
        id: this.signIn.id,
        label: this.signIn.label,
        codePage: this.signIn.codePage,
      },
      signInError: this.signInError,
    };
  }

  resolve(provider: AccountProvider, pinned?: string) {
    return threadAccount(this.stored(), provider, pinned);
  }

  /** The saved accounts, in the order the user put them. */
  list(): readonly StoredAccount[] {
    return this.stored().accounts;
  }

  /** Signs a new account in; it joins the list once the CLI has saved its sign-in. */
  async add(provider: AccountProvider, label: string) {
    await this.startSignIn(provider, randomUUID().slice(0, 8), label, true);
  }

  /** Runs the sign-in again, for an account whose login expired or was revoked. */
  async signInAgain(provider: AccountProvider, id: string) {
    const account = this.find(provider, id);
    await this.startSignIn(provider, id, account.label, false);
  }

  /**
   * Signs in the Google account new Antigravity threads start on, and waits
   * for it; false when that account uses a key, which needs no code.
   */
  async signInToGoogle() {
    const id = this.resolve("antigravity");
    if (!(await usesGoogleSignIn(accountHome("antigravity", id)))) return false;
    const { label } = this.find("antigravity", id);
    const { result } = await this.startSignIn("antigravity", id, label, false);
    const failure = await result;
    if (failure) throw failure;
    return true;
  }

  /** Calls `listener` whenever a sign-in has finished and saved an account. */
  onSignedIn(listener: (provider: AccountProvider) => void) {
    this.signedIn = listener;
  }

  cancelSignIn() {
    this.signIn?.cancel();
  }

  /** The code a page showed, for a sign-in waiting on one. */
  enterSignInCode(code: string) {
    if (!this.signIn?.enterCode || !this.signIn.codePage)
      throw new Error("No sign-in is waiting for a code.");
    this.signIn.enterCode(code);
  }

  /** Starts a sign-in; `result` settles once it's over, with why it failed. */
  private async startSignIn(
    provider: AccountProvider,
    id: string,
    label: string,
    fresh: boolean,
  ) {
    if (this.signIn || this.startingSignIn)
      throw new Error("Finish or cancel the sign-in that's already open.");
    this.startingSignIn = true;
    let codePage: Promise<string> | undefined;
    let flow: Omit<SignIn, "codePage">;
    try {
      if (id !== SYSTEM_ACCOUNT) await prepareProfile(provider, id);
      ({ codePage, ...flow } = await startSignIn(
        provider,
        accountEnv(provider, id),
      ));
    } catch (error) {
      if (fresh) await removeProfile(provider, id).catch(() => {});
      throw error;
    } finally {
      this.startingSignIn = false;
    }
    const signIn: OpenSignIn = { ...flow, provider, id, label };
    this.signIn = signIn;
    void codePage?.then((page) => {
      if (this.signIn !== signIn) return;
      signIn.codePage = page;
      void this.changed();
    });
    this.signInError = null;
    console.info(`[sign-in] ${provider} ${id}: started`);
    const result = flow.done
      .then(async () => {
        const { signedIn } = await readIdentity(provider, id);
        console.info(
          `[sign-in] ${provider} ${id}: the CLI finished${signedIn ? "" : ", but saved no account"}`,
        );
        if (!signedIn) throw new Error("The sign-in didn't save an account.");
        if (fresh)
          await this.store.update((s) => {
            const saved = this.stored(s.agentAccounts);
            saved.accounts.push({ provider, id, label });
            s.agentAccounts = saved;
          });
        // The account is saved; nothing the listener does can undo that.
        try {
          this.signedIn(provider);
        } catch (error) {
          console.warn(`[sign-in] ${provider} ${id}: after sign-in:`, error);
        }
      })
      .catch(async (e: Error) => {
        console.warn(`[sign-in] ${provider} ${id}: ${e.message}`);
        this.signInError =
          e.message === "Sign-in cancelled." ? null : e.message;
        if (fresh) await removeProfile(provider, id).catch(() => {});
        return e;
      })
      .finally(() => {
        if (this.signIn === signIn) this.signIn = null;
        void this.changed();
      });
    await this.changed();
    return { result };
  }

  private find(provider: AccountProvider, id: string) {
    const account = this.stored().accounts.find(
      (a) => a.provider === provider && a.id === id,
    );
    if (!account) throw new Error("That account is gone.");
    return account;
  }

  rename(provider: AccountProvider, id: string, label: string) {
    this.find(provider, id);
    return this.save((saved) => {
      for (const a of saved.accounts)
        if (a.provider === provider && a.id === id) a.label = label;
    });
  }

  async remove(provider: AccountProvider, id: string) {
    if (id === SYSTEM_ACCOUNT)
      throw new Error(
        "The CLI's own sign-in stays; sign out in the CLI instead.",
      );
    this.find(provider, id);
    await this.save((saved) => {
      saved.accounts = saved.accounts.filter(
        (a) => !(a.provider === provider && a.id === id),
      );
      if (saved.inUse[provider] === id)
        saved.inUse[provider] = saved.accounts.find(
          (a) => a.provider === provider,
        )!.id;
    });
    await removeProfile(provider, id);
  }

  use(provider: AccountProvider, id: string) {
    this.find(provider, id);
    return this.save((saved) => {
      saved.inUse[provider] = id;
    });
  }

  label(provider: AccountProvider, id: string) {
    return (
      this.stored().accounts.find((a) => a.provider === provider && a.id === id)
        ?.label ?? "Default"
    );
  }
}
