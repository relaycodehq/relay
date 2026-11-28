import { expect, it } from "vitest";
import {
  catchesUpFromVsCode,
  opensInVsCode,
  type FromTerminal,
} from "./terminal-sessions";

const from = (over: Partial<FromTerminal>): FromTerminal => ({
  provider: "codex",
  session: "codex-vscode-01",
  how: "forked",
  open: false,
  vscode: true,
  through: "m1",
  ...over,
});

it("offers VS Code the conversation of a thread that carries on a VS Code Codex chat", () => {
  expect(opensInVsCode({ fromTerminal: from({}) })).toBe(false);
  expect(
    opensInVsCode({ fromTerminal: from({}), hasCodexSession: true }),
  ).toBe(true);
  expect(opensInVsCode({ fromTerminal: from({ how: "resumed" }) })).toBe(true);
  expect(
    opensInVsCode({
      fromTerminal: from({ vscode: undefined }),
      hasCodexSession: true,
    }),
  ).toBe(false);
  expect(
    opensInVsCode({
      fromTerminal: from({ provider: "claude" }),
      hasCodexSession: true,
    }),
  ).toBe(false);
  expect(opensInVsCode({})).toBe(false);
});

it("catches up from VS Code for VS Code chats and Relay threads handed over to VS Code", () => {
  expect(
    catchesUpFromVsCode({ openedInVsCode: true, hasCodexSession: true }),
  ).toBe(true);
  expect(catchesUpFromVsCode({ openedInVsCode: true })).toBe(false);
  expect(catchesUpFromVsCode({ hasCodexSession: true })).toBe(false);
  expect(catchesUpFromVsCode({ fromTerminal: from({ how: "resumed" }) })).toBe(
    true,
  );
});
