// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { expect, it, vi } from "vitest";
import { api } from "../../lib/api";
import { lsp } from "../language-servers/client";
import { documents } from "./documents";
import { heardTexts, syncWithServer } from "./lsp-sync";
import { useLspRename } from "./useLspRename";

vi.mock("../../lib/api", () => ({
  api: { projectFile: vi.fn(), saveProjectFile: vi.fn() },
}));

vi.mock("../language-servers/client", () => ({
  lsp: {
    open: vi.fn(async () => ({ server: "vtsls", status: null })),
    change: vi.fn(async () => {}),
    save: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    rename: vi.fn(async () => []),
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("re-syncs clean open files whose earlier lsp.change failed before renaming", async () => {
  const where = "w-rename";
  const source = { kind: "project" as const, where };
  const disk = new Map([
    ["a.ts", "export const foo = 1;"],
    ["b.ts", "import { foo } from './a';"],
  ]);
  vi.mocked(api.projectFile).mockImplementation(async (_w, path) => ({
    contents: disk.get(path)!,
    version: disk.get(path)!,
    head: "h1",
    original: disk.get(path)!,
  }) as Awaited<ReturnType<typeof api.projectFile>>);
  vi.mocked(api.saveProjectFile).mockImplementation(
    async (_w, path, _head, _ver, contents) => {
      disk.set(path, contents);
      return { version: contents } as Awaited<ReturnType<typeof api.saveProjectFile>>;
    },
  );

  const docA = documents.get(source, "a.ts", () => []);
  const docB = documents.get(source, "b.ts", () => []);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const viewA = new EditorView({ doc: "export const foo = 1;" });
  vi.spyOn(viewA, "coordsAtPos").mockReturnValue({ left: 10, right: 20, top: 10, bottom: 25 });
  vi.spyOn(viewA, "focus").mockImplementation(() => {});

  try {
    await vi.waitFor(() => {
      expect(docA.state).toBeDefined();
      expect(docB.state).toBeDefined();
    });
    syncWithServer(docA);
    syncWithServer(docB);

    vi.mocked(lsp.change).mockRejectedValueOnce(new Error("transient bridge hiccup"));
    docB.edit({ changes: { from: 0, insert: "// note\n" }, userEvent: "input.type" });
    await vi.waitFor(() => expect(heardTexts(where).has("b.ts")).toBe(false));

    expect(await docB.save()).toBe(true);
    expect(docB.status.dirty).toBe(false);

    const errors: unknown[] = [];
    let rename!: ReturnType<typeof useLspRename>;
    function Probe() {
      rename = useLspRename({ doc: docA, where, enabled: true, onError: (e) => errors.push(e) });
      return rename.field ?? null;
    }
    act(() => root.render(createElement(Probe)));

    vi.mocked(lsp.rename).mockResolvedValueOnce([
      { path: "a.ts", edits: [{ line: 0, character: 13, endLine: 0, endCharacter: 16, newText: "bar" }] },
      { path: "b.ts", edits: [{ line: 1, character: 9, endLine: 1, endCharacter: 12, newText: "bar" }] },
    ]);

    act(() => {
      expect(rename.start(viewA, 14)).toBe(true);
    });
    const input = document.body.querySelector('input[aria-label="New name"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "bar");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(errors).toEqual([]);
    expect(heardTexts(where).has("b.ts")).toBe(true);
    expect(viewA.state.sliceDoc()).toBe("export const bar = 1;");
    expect(docB.text()).toBe("// note\nimport { bar } from './a';");
  } finally {
    act(() => root.unmount());
    host.remove();
    viewA.destroy();
    documents.close(source, "a.ts", true);
    documents.close(source, "b.ts", true);
  }
});
