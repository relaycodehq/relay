/** The same numbers for the same seed, so a pattern keeps its shape. */
export function seeded(seed: number) {
  let state = seed;
  return (min = 0, max = 1) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return min + (((t ^ (t >>> 14)) >>> 0) / 4294967296) * (max - min);
  };
}

/** Slow wandering between -1 and 1. */
export const wander = (x: number) =>
  (Math.sin(x) + Math.sin(x * 2.17 + 1.3) * 0.6 + Math.sin(x * 4.3 + 4) * 0.3) /
  1.9;
