import { expect, it } from "vitest";
import {
  quoteLabel,
  quoteMarkdown,
  selectionQuote,
  unquote,
} from "./composer-quotes";

it("sends a quote as a blockquote followed by a blank line", () => {
  expect(quoteMarkdown("one\ntwo")).toBe("> one\n> two\n\n");
  expect(unquote("> one\n> two\n\n")).toBe("one\ntwo");
  expect(unquote(">\n> \n> x")).toBe("\n\nx");
});

it("tidies a selection, keeping its indentation", () => {
  expect(selectionQuote("\r\n\n  one  \r\n\n\n\n\ttwo \n\n")).toBe(
    "  one\n\n\ttwo",
  );
  expect(selectionQuote(" \n ")).toBe("");
});

it("tidies a selection with a long run of spaces at once", () => {
  const line = `a${" ".repeat(40_000)}b`;
  const started = performance.now();
  expect(selectionQuote(`${line}  \n`)).toBe(line);
  expect(performance.now() - started).toBeLessThan(500);
});

it("truncates quote labels without cutting an emoji in half", () => {
  expect(quoteLabel("That matches\nthe carve-out for a binary", 20)).toBe(
    "That matches the ca…",
  );
  expect(quoteLabel("short", 20)).toBe("short");
  expect(quoteLabel("abcd🎉ef", 6)).toBe("abcd…");
});
