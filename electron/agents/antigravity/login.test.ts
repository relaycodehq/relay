import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
import { spawnExecutable } from "../../platform/executables";
import { terminate } from "../../platform/terminate";
import { startCodeLogin } from "./login";

vi.mock("../../platform/executables", () => ({ spawnExecutable: vi.fn() }));
vi.mock("../../platform/terminate", () => ({ terminate: vi.fn() }));

vi.mock("./install", () => ({
  ensureAntigravity: async () => ({ version: "1", command: "agy", args: [] }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

/** Starts a login and waits for its process. */
async function login() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  });
  vi.mocked(spawnExecutable).mockReturnValue(child as never);
  const started = startCodeLogin({ GEMINI_HOME: "/profile" });
  started.done.catch(() => {});
  await vi.waitFor(() => expect(spawnExecutable).toHaveBeenCalled());
  return { child, ...started };
}

it("tells of Google's whole link, then hands the CLI the code", async () => {
  const { child, codePage, done, enterCode } = await login();
  expect(vi.mocked(spawnExecutable).mock.calls[0]?.[1]).toEqual(
    expect.arrayContaining(["acp", "--login", "--gemini-dir", "/profile"]),
  );
  // The link can arrive in pieces.
  child.stdout.write("Open this:\n\n  https://accounts.google.com/o/oauth2/a");
  child.stdout.write("uth?state=1\n\nThen paste the authorization code\n");
  await expect(codePage).resolves.toBe(
    "https://accounts.google.com/o/oauth2/auth?state=1",
  );

  enterCode(" 4/code \n");
  expect(String(child.stdin.read())).toBe("4/code\n");
  child.emit("close", 0);
  await expect(done).resolves.toBeUndefined();
});

it.each([
  [
    'couldn\'t log in: token exchange failed: oauth2: "invalid_grant" "Bad Request"',
    "Google didn't accept that code",
  ],
  ["couldn't log in: the network is down", "the network is down"],
  ["Then paste the authorization code", "The sign-in didn't finish."],
])("says why a login failed: %s", async (said, message) => {
  const { child, done, enterCode } = await login();
  child.stdout.write(`${said}\n`);
  await vi.waitFor(() => expect(child.stdout.readableLength).toBe(0));
  // A code entered as the CLI exits has nowhere to go.
  enterCode("late");
  child.stdin.emit("error", new Error("write EPIPE"));
  child.emit("close", 1);
  await expect(done).rejects.toThrow(message);
});

it("stops the CLI when cancelled, and calls it that", async () => {
  const { child, done, cancel } = await login();
  cancel();
  expect(terminate).toHaveBeenCalledWith(child);
  child.emit("close", null);
  await expect(done).rejects.toThrow("Sign-in cancelled.");
});

it("starts nothing when cancelled before the CLI is ready", async () => {
  const { done, cancel } = startCodeLogin({});
  cancel();
  await expect(done).rejects.toThrow("Sign-in cancelled.");
  expect(spawnExecutable).not.toHaveBeenCalled();
});
