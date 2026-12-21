import { useLayoutEffect, useRef } from "react";

// Keep a worker at the same height while the time window moves. New arrivals
// take vacant lanes first, so a long drag can't accumulate empty rows.
function placeWorkers(previous: string[], ids: string[], moving: boolean) {
  const arrivals = ids.filter((id) => !previous.includes(id));
  const lanes = previous.map((id) => {
    if (ids.includes(id)) return id;
    return arrivals.shift() ?? "";
  });
  lanes.push(...arrivals);
  while (lanes.length && !lanes.at(-1)) lanes.pop();
  return moving ? lanes : lanes.filter(Boolean);
}

export function useWorkerLanes(ids: string[], moving: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const previous = useRef<string[]>([]);
  const lanes = placeWorkers(previous.current, ids, moving);

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = lanes;
    if (!viewport.current || !before.length) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    for (const row of viewport.current.querySelectorAll<HTMLElement>(
      "[data-lane]",
    )) {
      const id = row.dataset.lane!;
      const from = before.indexOf(id);
      const to = lanes.indexOf(id);
      if (from === to || to < 0) continue;
      row.getAnimations().forEach((animation) => animation.cancel());
      if (from < 0) {
        row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 110 });
      } else {
        const offset = (from - to) * row.offsetHeight;
        row.animate(
          [{ transform: `translateY(${offset}px)` }, { transform: "none" }],
          {
            duration: 180,
            easing: "cubic-bezier(.2,.75,.3,1)",
          },
        );
      }
    }
  });

  return { lanes, viewport };
}
