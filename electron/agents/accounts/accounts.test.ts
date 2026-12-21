import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import type { StoredAccounts } from "../../../shared/agent-accounts";
import { Store } from "../../app/store";
import type { SignIn } from "./sign-in";

const signedIn = new Set<string>();

vi.mock("./identity", () => ({
  readIdentity: async (provider: string, id: string) => ({
    signedIn: signedIn.has(`${provider}:${id}`),
  }),
}));

vi.mock("./profiles", () => ({
  accountEnv: () => ({}),
  prepareProfile: async () => "",
  removeProfile: async () => {},
  setProfilesRoot: () => {},
  usualHome: (provider: string) => `/home/.${provider}`,
  profileDir: (provider: string, id: string) => `/profiles/${provider}/${id}`,
}));

let signInFlow: SignIn = { done: Promise.resolve(), cancel: () => {} };
let startSignInHook: (() => Promise<SignIn>) | undefined;

vi.mock("./sign-in", () => ({
  startSignIn: async () => (startSignInHook ? startSignInHook() : signInFlow),
}));

vi.mock("../antigravity", () => ({ usesGoogleSignIn: async () => true }));

const { AgentAccounts, accountFor, accountHomes } = await import(".");

function fakeStore(saved: StoredAccounts) {
  let state = { agentAccounts: saved } as ReturnType<Store["get"]>;
  return {
    get: () => state,
    update: async (fn: (s: typeof state) => void) => {
      const next = structuredClone(state);
      fn(next);
      state = next;
    },
  } as unknown as Store;
}

const three: StoredAccounts = {
  accounts: [
    { provider: "claude", id: "default", label: "Personal" },
    { provider: "claude", id: "work", label: "Work" },
    { provider: "claude", id: "client", label: "Client" },
  ],
};

beforeEach(() => {
  signedIn.clear();
  signInFlow = { done: Promise.resolve(), cancel: () => {} };
  startSignInHook = undefined;
  for (const id of ["default", "work", "client"]) signedIn.add(`claude:${id}`);
});

it("keeps a thread on its account, and moves one whose account is gone to the one in use", async () => {
  const accounts = new AgentAccounts(
    fakeStore({ ...three, inUse: { claude: "work" } }),
    () => {},
  );
  expect(accountFor("claude", "client")).toBe("client");
  await accounts.remove("claude", "client");
  expect(accountFor("claude", "client")).toBe("work");
  await accounts.remove("claude", "work");
  // The usual sign-in is always there, and takes over what was in use.
  expect(accountFor("claude")).toBe("default");
  expect(accountFor("codex")).toBe("default");
});

it("lists the usual sign-in's folder first however the accounts are ordered", async () => {
  // Saved by a version that could reorder accounts.
  const accounts = new AgentAccounts(
    fakeStore({ accounts: [...three.accounts.slice(1), three.accounts[0]!] }),
    () => {},
  );
  expect(
    accounts
      .list()
      .filter((a) => a.provider === "claude")
      .map((a) => a.id),
  ).toEqual(["work", "client", "default"]);
  expect(
    accountHomes()
      .filter((h) => h.provider === "claude")
      .map((h) => h.home),
  ).toEqual([
    "/home/.claude",
    "/profiles/claude/work",
    "/profiles/claude/client",
  ]);
});

it("keeps both of two account changes made at once", async () => {
  const dir = await mkdtemp(join(tmpdir(), "relay-accounts-"));
  try {
    const store = new Store(dir);
    await store.load();
    await store.update((s) => {
      s.agentAccounts = three;
    });
    const accounts = new AgentAccounts(store, () => {});
    await Promise.all([
      accounts.remove("claude", "work"),
      accounts.use("claude", "client"),
    ]);
    expect(accounts.list().map((a) => a.id)).not.toContain("work");
    expect(accountFor("claude")).toBe("client");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it("tells of a sign-in once it has saved an account, and not of one that saved none", async () => {
  const accounts = new AgentAccounts(fakeStore(three), () => {});
  const signIns = vi.fn();
  accounts.onSignedIn(signIns);

  await accounts.signInAgain("antigravity", "default");
  await vi.waitFor(async () =>
    expect(await accounts.state()).toMatchObject({
      signingIn: null,
      signInError: expect.stringMatching(/didn't save/),
    }),
  );
  expect(signIns).not.toHaveBeenCalled();

  signedIn.add("antigravity:default");
  await accounts.signInAgain("antigravity", "default");
  await vi.waitFor(() =>
    expect(signIns).toHaveBeenCalledExactlyOnceWith("antigravity"),
  );
});

it("waits for the code Google's page shows, then for the account it saves", async () => {
  let finish = () => {};
  const codes: string[] = [];
  signInFlow = {
    done: new Promise<void>((resolve) => (finish = resolve)),
    codePage: Promise.resolve("https://accounts.google.com/code"),
    cancel: () => {},
    enterCode: (code) => {
      codes.push(code);
      signedIn.add("antigravity:default");
      finish();
    },
  };
  const accounts = new AgentAccounts(fakeStore(three), () => {});
  expect(() => accounts.enterSignInCode("early")).toThrow(/No sign-in/);

  const signingIn = accounts.signInToGoogle();
  await vi.waitFor(async () =>
    expect((await accounts.state()).signingIn?.codePage).toBe(
      "https://accounts.google.com/code",
    ),
  );
  accounts.enterSignInCode("4/code");
  await expect(signingIn).resolves.toBe(true);
  expect(codes).toEqual(["4/code"]);
});

it("fails the caller's sign-in with what went wrong, and takes another after", async () => {
  const accounts = new AgentAccounts(fakeStore(three), () => {});
  const rejected = Promise.reject(new Error("Google didn't accept that code."));
  signInFlow = { done: rejected, cancel: () => {} };
  await expect(accounts.signInToGoogle()).rejects.toThrow(/didn't accept/);

  signedIn.add("antigravity:default");
  signInFlow = { done: Promise.resolve(), cancel: () => {} };
  await expect(accounts.signInToGoogle()).resolves.toBe(true);
});

it("refuses a concurrent sign-in while the first is still starting", async () => {
  let releaseSpawn!: (flow: SignIn) => void;
  let finishFirst!: () => void;
  const cancelFirst = vi.fn();
  let spawns = 0;
  startSignInHook = () => {
    spawns += 1;
    return new Promise<SignIn>((resolve) => (releaseSpawn = resolve));
  };
  const accounts = new AgentAccounts(fakeStore(three), () => {});

  const first = accounts.signInAgain("claude", "default");
  await expect(accounts.add("claude", "Second")).rejects.toThrow(
    /already open/,
  );

  releaseSpawn({
    done: new Promise<void>((resolve) => (finishFirst = resolve)),
    cancel: cancelFirst,
  });
  await first;
  expect(spawns).toBe(1);

  accounts.cancelSignIn();
  expect(cancelFirst).toHaveBeenCalledTimes(1);
  finishFirst();
  await vi.waitFor(async () =>
    expect((await accounts.state()).signingIn).toBeNull(),
  );
});
