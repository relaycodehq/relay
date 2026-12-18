// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComputerThreads } from "../../../shared/computer-threads";
import type { FamilyFolds } from "../../../shared/family-folds";
import { api } from "../../lib/api";
import { ActivityEnd } from "./ActivityEnd";

vi.mock("../../lib/api", () => ({ api: { computerThreads: vi.fn() } }));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
});

const thread = (
  id: string,
  more: Partial<ComputerThreads["threads"][number]> = {},
): ComputerThreads["threads"][number] => ({
  id,
  projectId: "p",
  title: id,
  scope: { kind: "project" },
  updated: Date.now(),
  section: "active",
  ...more,
});

function Activity() {
  const [folds, setFolds] = useState<FamilyFolds>({});
  return (
    <ActivityEnd
      quietHere={false}
      folds={folds}
      onFold={(id, open) => setFolds({ [id]: !open })}
    />
  );
}

const card = (title: string) =>
  [...host.querySelectorAll(".sb-card")].find(
    (c) => c.querySelector(".sb-card-title")?.textContent === title,
  );

it("brings up a started thread that needs you, on its card and its folded lead's", async () => {
  const startedBy = { chatId: "lead", agent: "codex" as const };
  vi.mocked(api.computerThreads).mockResolvedValue([
    {
      id: "mini",
      name: "Mini",
      online: true,
      projects: [],
      threads: [
        thread("lead"),
        thread("asks", { startedBy, waiting: true }),
        thread("done", { startedBy }),
      ],
    },
  ]);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <Activity />
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(card("asks")).toBeDefined());
  // Hover trades a card's state for its actions, so one with none has no place for them.
  expect(card("asks")!.textContent).toContain("Needs input");
  expect(card("asks")!.querySelector(".sb-card-actions")).toBeNull();
  expect(card("done")!.querySelector(".sb-card-actions button")).not.toBeNull();

  await act(async () =>
    host.querySelector<HTMLButtonElement>(".sb-card-family")!.click(),
  );
  expect(card("asks")).toBeUndefined();
  expect(card("lead")!.textContent).toContain("Needs input");
  expect(card("lead")!.classList.contains("dim")).toBe(false);
});
