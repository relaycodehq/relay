import { clamp, smooth } from "../stage";
import { seeded, wander } from "./randomness";

/** The frosted part of the composer, with (0, 0) at its own top left. */
export interface Pane {
  w: number;
  h: number;
  /** Where the toolbar starts. */
  floor: number;
}

/** Ice grows this far in from the right, clear of what's being written. */
const FROSTED = 250;

/** Where the frosted part of a composer `w` wide starts. */
export const frostedFrom = (w: number) => Math.max(w * 0.6, w - FROSTED);

/** How cold the glass is, how strongly ice may show, and how fronds bend. */
export function coldGlass(
  pane: Pane,
  cols: number,
  rows: number,
  pattern: number,
) {
  const data = new Float32Array(cols * rows * 4);
  const phase = phaseOf(pattern);
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const x = ((col + 0.5) / cols) * pane.w;
      const y = ((row + 0.5) / rows) * pane.h;
      const arrives = smooth(x / 60);
      const bend = Math.sin(x * 0.017 + phase) * Math.cos(y * 0.023 - phase);
      data.set(
        [
          temperature(pane, x, y, phase),
          arrives * strength(pane, x, y),
          0.5 + 0.5 * bend,
          arrives,
        ],
        (row * cols + col) * 4,
      );
    }
  return data;
}

export const phaseOf = (pattern: number) => seeded(pattern)(0, 100);

/** 0 at the frame, over 1 (melting) where the ice has to stop. */
export function temperature(pane: Pane, x: number, y: number, phase: number) {
  const { w, h } = pane;
  const right = clamp(x / w) ** 1.35;
  const wave = 0.5 + 0.5 * wander(x * 0.019 + phase);
  const waveDown = 0.5 + 0.5 * wander(y * 0.034 + phase * 2);
  const top = 1 + right * (20 + wave * 34);
  const bottom = 1 + right * (18 + (1 - wave) * 32);
  const side = 38 + waveDown * 62;
  const near = Math.min(y / top, (h - y) / bottom, (w - x) / side);
  return clamp(near * near * 1.12, 0, 1.25);
}

/** Fainter behind the toolbar, the paperclip and the × beside it. */
function strength({ w, h, floor }: Pane, x: number, y: number) {
  const tools = smooth((y - floor + 2) / 8) * smooth((h - 8 - y) / 6);
  const aside = Math.min(Math.abs(x - (w - 27)), Math.abs(x - (w - 57)));
  const icons = smooth((30 - Math.hypot(aside, y - 29)) / 20);
  return (1 - 0.68 * tools) * (1 - 0.78 * icons);
}
