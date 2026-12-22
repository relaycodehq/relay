// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoadLine } from "./LoadLine";

let reduced: boolean;
let root: Root;
let page: HTMLElement;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  reduced = false;
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  page = document.createElement("div");
  root = createRoot(page);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (readings: number[], at: number, flowMs = 1000) =>
  act(() =>
    root.render(<LoadLine readings={readings} at={at} flowMs={flowMs} />),
  );

const slots = () =>
  page
    .querySelector("polyline")!
    .getAttribute("points")!
    .split(" ")
    .map((point) => Number(point.split(",")[0]));

it("keeps every reading a slot apart, however few there are", () => {
  show([5, 9], 1);
  expect(slots()).toEqual([60, 61]);
  show([5, 9, 7], 2);
  expect(slots()).toEqual([59, 60, 61]);
});

/** How far left the line stands, in slots. */
const moved = () =>
  Math.round(
    Math.abs(
      parseFloat(page.querySelector("svg")!.style.transform.slice(11)) * 6.1,
    ),
  ) / 10;

it("brings each reading in a step at a time, the same one again too", () => {
  for (const at of [1, 2]) {
    show([5, 5], at);
    expect(moved()).toBe(0);
    vi.advanceTimersByTime(400);
    expect(moved()).toBe(0.4);
    // The next one is late: it waits where it ends.
    vi.advanceTimersByTime(2000);
    expect(moved()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  }
});

it("stands still when told, and for reduced motion", () => {
  show([5, 5], 1);
  show([5, 5], 2, 0);
  expect(moved()).toBe(1);
  reduced = true;
  show([5, 5], 3);
  expect(moved()).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
});
