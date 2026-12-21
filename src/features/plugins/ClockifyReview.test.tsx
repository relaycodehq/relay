// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ClockifyReview as Review } from "../../../shared/clockify";

const apiMock = vi.hoisted(() => ({
  saveClockifyReview: vi.fn(),
  submitClockifyReview: vi.fn(),
  discardClockifyReview: vi.fn(),
  describeClockifyReview: vi.fn(),
  clockifyProjects: vi.fn(async () => [
    { id: "cp1", name: "Acme", color: "#3366ff" },
  ]),
  projects: vi.fn(async () => [{ id: "p1", name: "Acme Repo" }]),
}));

vi.mock("../../lib/api", () => ({ api: apiMock }));

const { ClockifyReview } = await import("./ClockifyReview");

const sampleReview = (): Review => ({
  start: Date.parse("2026-09-30T08:00:00Z"),
  end: Date.parse("2026-09-30T09:00:00Z"),
  blocks: [
    {
      id: "b1",
      start: Date.parse("2026-09-30T08:00:00Z"),
      end: Date.parse("2026-09-30T09:00:00Z"),
      relayProjectId: "p1",
      clockifyProjectId: "cp1",
      description: "Stale description",
      chatIds: [],
    },
  ],
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
  }
  apiMock.saveClockifyReview.mockReset();
  apiMock.submitClockifyReview.mockReset();
  apiMock.discardClockifyReview.mockReset();
  apiMock.describeClockifyReview.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("retains pending edits and skips submitClockifyReview when saveClockifyReview fails", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  apiMock.saveClockifyReview.mockRejectedValueOnce(new Error("Disk full"));

  await act(async () => {
    root.render(
      <QueryClientProvider client={qc}>
        <ClockifyReview review={sampleReview()} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
  });

  const textarea = document.body.querySelector("textarea") as HTMLTextAreaElement;
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    set.call(textarea, "Corrected description");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(textarea.value).toBe("Corrected description");

  const sendButton = [...document.body.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Send to Clockify"),
  )!;
  await act(async () => {
    sendButton.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(apiMock.saveClockifyReview).toHaveBeenCalledWith([
    { id: "b1", description: "Corrected description" },
  ]);
  expect(apiMock.submitClockifyReview).not.toHaveBeenCalled();
  expect(textarea.value).toBe("Corrected description");
  expect(document.body.textContent).toContain("Disk full");
});

it("keeps the modal open when discardClockifyReview rejects", async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  apiMock.discardClockifyReview.mockRejectedValueOnce(
    new Error("Could not save"),
  );
  const onClose = vi.fn();

  await act(async () => {
    root.render(
      <QueryClientProvider client={qc}>
        <ClockifyReview review={sampleReview()} onClose={onClose} />
      </QueryClientProvider>,
    );
  });

  const discardButton = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent === "Discard",
  )!;
  await act(async () => {
    discardButton.click();
  });

  const dropButton = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent === "Drop",
  )!;
  await act(async () => {
    dropButton.click();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(apiMock.discardClockifyReview).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Could not save");
});
