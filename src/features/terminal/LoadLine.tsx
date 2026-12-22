import { useLayoutEffect, useRef } from "react";

/** Seconds across: one reading a slot, each in its place from the start. */
const SLOTS = 60;
/** Readings kept: the slots' two ends, and the one coming in from the right. */
export const LOAD_READINGS = SLOTS + 2;
const HEIGHT = 12;
/** The line is this wide, a slot of it past the right edge, and rests moved left by that slot. */
const WIDTH = SLOTS + 1;
/**
 * Moves per reading, each under a pixel of a sharp screen on the card. A
 * timer makes them: with an animation running, even a stepped one, Chromium
 * wakes for every refresh of the screen, which took 17% of a core.
 */
const STEPS = 5;
const movedBy = (slots: number) =>
  `translateX(${((-100 * slots) / WIDTH).toFixed(3)}%)`;
const REST = movedBy(1);

const reducedMotion = () =>
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The computer's load, flowing left as readings come in: each starts a slot
 * past the right edge and the line takes until the next one to bring it in,
 * so it never stands still or jumps. `flowMs` is that time; 0 leaves it
 * standing, for a window nobody is looking at.
 */
export function LoadLine({
  readings,
  at,
  flowMs,
}: {
  /** 0–100, oldest first. */
  readings: readonly number[];
  /** When the newest was read; every reading moves the line, the same one again too. */
  at: number;
  flowMs: number;
}) {
  const line = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = line.current;
    if (!svg || !flowMs || reducedMotion()) return;
    let step = 0;
    svg.style.transform = movedBy(0);
    const timer = setInterval(() => {
      svg.style.transform = movedBy(++step / STEPS);
      if (step === STEPS) clearInterval(timer);
    }, flowMs / STEPS);
    return () => {
      clearInterval(timer);
      svg.style.transform = REST;
    };
  }, [at, flowMs]);
  const points = readings.map((share, i) => {
    const x = WIDTH - (readings.length - 1 - i);
    const y = HEIGHT - 0.75 - (Math.min(share, 100) / 100) * (HEIGHT - 1.5);
    return `${x},${y.toFixed(2)}`;
  });
  return (
    <div className="running-computer-spark" aria-hidden>
      <svg
        ref={line}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        style={{ width: `${(100 * WIDTH) / SLOTS}%`, transform: REST }}
      >
        {points.length > 1 && (
          <path
            className="area"
            d={`M${WIDTH - points.length + 1},${HEIGHT} L${points.join(" L")} L${WIDTH},${HEIGHT} Z`}
          />
        )}
        <polyline points={points.join(" ")} />
      </svg>
    </div>
  );
}
