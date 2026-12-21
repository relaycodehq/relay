import { expect, it } from "vitest";
import { decorationOn } from "./season";

it.each([
  ["the last minute of November", new Date(2026, 10, 30, 23, 59), undefined],
  ["the first minute of December", new Date(2026, 11, 1), "snow"],
  ["the last minute of December 30", new Date(2026, 11, 30, 23, 59), "snow"],
  ["the first minute of New Year's Eve", new Date(2026, 11, 31), "fuse"],
  ["the last minute of the year", new Date(2026, 11, 31, 23, 59), "fuse"],
  ["the first minute of the new one", new Date(2027, 0, 1), "frost"],
  ["the last minute of January", new Date(2027, 0, 31, 23, 59), "frost"],
  ["the first minute of February", new Date(2027, 1, 1), undefined],
])("on %s", (_, day, decoration) => {
  expect(decorationOn(day)).toBe(decoration);
});
