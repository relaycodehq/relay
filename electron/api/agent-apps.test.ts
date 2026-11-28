import { expect, it, vi } from "vitest";
import { shell } from "electron";
import type { ApiContext } from "./context";
import { agentAppHandlers } from "./agent-apps";

vi.mock("electron", () => ({ shell: { openExternal: vi.fn() } }));

const THREAD = "11111111-1111-4111-8111-111111111111";
const COPY = "01a21950-3146-7713-9497-0b58062171a6";

function handlers(handOverCodex: (id: string) => Promise<string>) {
  const projectChats = { sessionControls: { handOverCodex } };
  return agentAppHandlers({ projectChats } as unknown as ApiContext);
}

it("lets go of the thread's Codex copy, then opens it in VS Code", async () => {
  const handOver = vi.fn(async () => COPY);
  await handlers(handOver).openThreadInVsCode([THREAD]);
  expect(handOver).toHaveBeenCalledWith(THREAD);
  expect(shell.openExternal).toHaveBeenCalledWith(
    `vscode://openai.chatgpt/local/${COPY}`,
  );
});

it("opens nothing when Relay can't let go of the thread", async () => {
  vi.mocked(shell.openExternal).mockClear();
  const refused = async () => {
    throw new Error("Wait for the current answer");
  };
  await expect(handlers(refused).openThreadInVsCode([THREAD])).rejects.toThrow(
    "Wait for the current answer",
  );
  expect(shell.openExternal).not.toHaveBeenCalled();
});
