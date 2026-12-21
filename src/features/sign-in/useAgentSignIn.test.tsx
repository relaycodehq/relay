// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { useAgentSignIn } from "./useAgentSignIn";

vi.mock("../../lib/api", () => ({
  api: {
    enterAgentAccountSignInCode: vi.fn(),
    cancelAgentAccountSignIn: vi.fn(),
    openExternal: vi.fn(),
  },
}));

vi.mock("../accounts/agent-accounts", () => ({
  useAgentAccounts: () => ({
    accounts: [],
    inUse: { claude: "default", codex: "default", antigravity: "default" },
    signingIn: {
      provider: "antigravity",
      id: "default",
      label: "Default",
      codePage: "https://accounts.google.com/o/oauth2/v2/auth",
    },
    signInError: null,
  }),
}));

vi.mock("../terminal/thread-terminals", () => ({
  prefillSignIn: vi.fn(),
}));

vi.mock("../updates/agent-updates", () => ({
  signInAgent: vi.fn(),
}));

const enterCodeMock = vi.mocked(api.enterAgentAccountSignInCode);
const openExternalMock = vi.mocked(api.openExternal);

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

function CodeOnlyHost() {
  const signIn = useAgentSignIn("antigravity", {});
  return <>{signIn.codeForm}</>;
}

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  enterCodeMock.mockReset();
  openExternalMock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("renders SignInCode errors inside codeForm so hosts hiding hint still surface them", async () => {
  openExternalMock.mockRejectedValueOnce(new Error("Could not open browser"));
  enterCodeMock.mockRejectedValueOnce(
    new Error("Code exceeds 4000 characters"),
  );

  await act(async () => {
    root.render(<CodeOnlyHost />);
  });

  expect(container.querySelector('[role="alert"]')).toBeNull();

  const openAgain = [...container.querySelectorAll("button")].find((button) =>
    button.textContent?.includes("Open Google again"),
  )!;
  await act(async () => {
    openAgain.click();
    await Promise.resolve();
  });

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "Could not open browser",
  );

  const input = container.querySelector("input") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "bad-code");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    container
      .querySelector("form.sign-in-code")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });

  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    "Code exceeds 4000 characters",
  );
});
