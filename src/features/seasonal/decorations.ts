import { fileSetting } from "../../lib/settings-file";
import { useTodaysDecoration } from "./season";

/**
 * Settings → Appearance: seasonal decorations, on until turned off there or
 * with the composer's ×.
 */
const decorations = fileSetting<boolean>({
  path: ["seasonalDecorations"],
  parse: (saved) => saved !== false,
  serialize: (on) => (on ? undefined : false),
});

export const useDecorationsOn = decorations.use;
export const setDecorationsOn = decorations.set;

/** What the composer wears now, if anything. */
export function useDecoration() {
  const today = useTodaysDecoration();
  return useDecorationsOn() ? today : undefined;
}
