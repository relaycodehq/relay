// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { setCodexVsCodeLink, ThreadVsCodeLink } from "./OpenInVsCode";

vi.mock("../../lib/api", () => ({
  api: { openThreadInVsCode: vi.fn(async () => {}) },
}));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  act(() => setCodexVsCodeLink(false));
});

const show = (
  agent: "codex" | "claude",
  chatId?: string,
  hasCodexSession = true,
) =>
  act(() =>
    root.render(
      <ThreadVsCodeLink
        chat={
          chatId
            ? { id: chatId, ...(hasCodexSession ? { hasCodexSession: true } : {}) }
            : undefined
        }
        agent={agent}
      />,
    ),
  );

it("offers a Codex thread to VS Code only when Settings ask for it and Codex has a session", () => {
  show("codex", "t1");
  expect(container.textContent).toBe("");
  act(() => setCodexVsCodeLink(true));
  expect(container.textContent).toBe("Open in VS Code");
  show("codex", "t1", false);
  expect(container.textContent).toBe("");
  show("claude", "t1");
  expect(container.textContent).toBe("");
  // No thread yet: nothing to open.
  show("codex");
  expect(container.textContent).toBe("");
});

it("opens the thread in VS Code", async () => {
  act(() => setCodexVsCodeLink(true));
  show("codex", "t1");
  await act(async () => container.querySelector("button")!.click());
  expect(api.openThreadInVsCode).toHaveBeenCalledWith("t1");
});
