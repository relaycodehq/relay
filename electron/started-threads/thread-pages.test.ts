import { describe, expect, it, vi } from "vitest";
import type { PageLook } from "../html-renders/look";
import { ThreadPages } from "./thread-pages";

describe("ThreadPages.ask", () => {
  it("rethrows abort errors from look and skips saving when already aborted", async () => {
    const ask = vi.fn(async () => undefined);
    const controller = new AbortController();
    const pages = new ThreadPages(
      {
        showRender: vi.fn(async () => {}),
        showPreview: vi.fn(async () => {}),
        ask,
      },
      {
        look: vi.fn(
          (_html, _opts, signal) =>
            new Promise<PageLook>((_, reject) => {
              signal?.addEventListener(
                "abort",
                () => reject(new Error("Cancelled.")),
                { once: true },
              );
            }),
        ),
      },
    );

    const pending = pages.ask(
      "chat-1",
      { title: "Pick", html: "<p>x</p>" },
      controller.signal,
    );
    controller.abort();
    await expect(pending).rejects.toThrow("Cancelled.");
    expect(ask).not.toHaveBeenCalled();

    const headless = new ThreadPages(
      {
        showRender: vi.fn(async () => {}),
        showPreview: vi.fn(async () => {}),
        ask,
      },
      {},
    );
    await expect(
      headless.ask("chat-1", { title: "Pick", html: "<p>x</p>" }, controller.signal),
    ).rejects.toThrow();
    expect(ask).not.toHaveBeenCalled();
  });
});
