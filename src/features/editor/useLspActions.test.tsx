// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { lsp } from "../language-servers/client";
import { documents } from "./documents";
import { useLspActions } from "./useLspActions";

vi.mock("../../lib/api", () => ({
  api: { projectFile: vi.fn(), lspStatus: vi.fn(async () => []) },
}));

vi.mock("../language-servers/client", () => ({
  lsp: {
    change: vi.fn(async () => {}),
    references: vi.fn(async () => []),
    definition: vi.fn(async () => []),
    documentSymbols: vi.fn(async () => []),
    status: vi.fn(async () => []),
  },
  onLspStatus: vi.fn(() => () => {}),
  onLspDiagnostics: vi.fn(() => () => {}),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("drops late usages/structure responses after Esc or after a newer picker opens", async () => {
  const where = "w-actions";
  const source = { kind: "project" as const, where };
  vi.mocked(api.projectFile).mockResolvedValue({
    contents: "export function alpha() {}\nalpha();\n",
    version: "v1",
    head: "h1",
    original: "export function alpha() {}\nalpha();\n",
  } as Awaited<ReturnType<typeof api.projectFile>>);
  const doc = documents.get(source, "a.ts", () => []);
  await vi.waitFor(() => expect(doc.state).toBeDefined());

  const opened: unknown[] = [];
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  let actions!: ReturnType<typeof useLspActions>;
  function Probe() {
    actions = useLspActions({
      doc,
      where,
      enabled: true,
      onOpen: (target) => opened.push(target),
      onError: () => {},
    });
    return createElement("div", null, actions.overlay);
  }
  act(() => root.render(createElement(Probe)));

  const view = new EditorView({ doc: doc.text() });
  const pressEscape = () =>
    act(() => {
      (document.body.querySelector('[role="dialog"] input') as HTMLInputElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });

  try {
    let resolveRefs1!: (v: Awaited<ReturnType<typeof lsp.references>>) => void;
    vi.mocked(lsp.references).mockImplementationOnce(
      () => new Promise((resolve) => (resolveRefs1 = resolve)),
    );
    let pendingRefs1!: Promise<boolean>;
    await act(async () => {
      pendingRefs1 = actions.references(view, 16);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="Usages"]')).toBeTruthy();
    pressEscape();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => {
      resolveRefs1([{ path: "a.ts", outside: false, line: 1, character: 0, endLine: 1, endCharacter: 5 }]);
      await pendingRefs1;
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    let resolveRefs2!: (v: Awaited<ReturnType<typeof lsp.references>>) => void;
    vi.mocked(lsp.references).mockImplementationOnce(
      () => new Promise((resolve) => (resolveRefs2 = resolve)),
    );
    vi.mocked(lsp.documentSymbols).mockResolvedValueOnce([
      { path: "a.ts", name: "alpha", kind: "function", line: 0, character: 16, endLine: 0, endCharacter: 21 },
    ]);
    let pendingRefs2!: Promise<boolean>;
    await act(async () => {
      pendingRefs2 = actions.references(view, 16);
      await new Promise((r) => setTimeout(r, 0));
    });
    pressEscape();
    await act(async () => {
      await actions.fileStructure();
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="File structure"]')).toBeTruthy();

    await act(async () => {
      resolveRefs2([{ path: "a.ts", outside: false, line: 1, character: 0, endLine: 1, endCharacter: 5 }]);
      await pendingRefs2;
    });
    expect(document.body.querySelector('[role="dialog"][aria-label="File structure"]')).toBeTruthy();
    pressEscape();

    vi.mocked(lsp.definition).mockResolvedValueOnce([
      { path: "a.ts", outside: false, line: 0, character: 16, endLine: 0, endCharacter: 21 },
    ]);
    let resolveRefs3!: (v: Awaited<ReturnType<typeof lsp.references>>) => void;
    vi.mocked(lsp.references).mockImplementationOnce(
      () => new Promise((resolve) => (resolveRefs3 = resolve)),
    );
    let pendingDef!: Promise<boolean>;
    await act(async () => {
      pendingDef = actions.definition(view, 17);
      await new Promise((r) => setTimeout(r, 10));
    });
    pressEscape();
    await act(async () => {
      resolveRefs3([{ path: "a.ts", outside: false, line: 1, character: 0, endLine: 1, endCharacter: 5 }]);
      await pendingDef;
    });
    expect(opened).toEqual([]);
  } finally {
    act(() => root.unmount());
    host.remove();
    view.destroy();
    documents.close(source, "a.ts", true);
  }
});
