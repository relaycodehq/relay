import { useSyncExternalStore } from "react";

export type Decoration = "snow" | "fuse" | "frost";

const JANUARY = 0;
const DECEMBER = 11;

/** What the composer wears on `day`: snow all December, a lit fuse on its last day, then frost. */
export function decorationOn(day: Date): Decoration | undefined {
  if (day.getMonth() === JANUARY) return "frost";
  if (day.getMonth() !== DECEMBER) return undefined;
  return day.getDate() === 31 ? "fuse" : "snow";
}

/** A window left open overnight wakes up to the right one. */
function followTheClock(changed: () => void) {
  const timer = setInterval(changed, 60_000);
  window.addEventListener("focus", changed);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", changed);
  };
}

export const useTodaysDecoration = () =>
  useSyncExternalStore(followTheClock, () => decorationOn(new Date()));
