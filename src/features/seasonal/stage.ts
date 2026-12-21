import { CORNER, type Edge, type Point } from "./edge";

/** How far a decoration reaches outside the composer; seasonal.css has it too. */
export const BLEED = 16;

/** What a decoration draws with. */
export interface Stage {
  w: number;
  h: number;
  dark: boolean;
  /** Behind the text and controls, clipped to the composer. */
  under: CanvasRenderingContext2D;
  /** In front of everything, reaching BLEED past the edge. */
  over: CanvasRenderingContext2D;
  edge: Edge;
  /** The Send button's middle and radius, while it's there. */
  send?: Point & { r: number };
  /** The microphone's button. */
  mic: Point;
  /** Where the toolbar starts. */
  floor: number;
  /** Seconds since the decoration started. */
  time: number;
}

export interface Scene {
  /** Seconds to run before it's first seen, so it doesn't start empty. */
  warmUp: number;
  /** Seconds to run instead for a still picture, if that isn't how it starts. */
  readonly stillAfter?: number;
  /** Nothing moves, so there's nothing to draw again. */
  readonly isAtRest?: boolean;
  draw(stage: Stage, dt: number): void;
  /** A new prompt opened. */
  begun?(): void;
  sent(stage: Stage): void;
  typed?(stage: Stage): void;
  /** The pointer moved to `at`; says whether that disturbed anything. */
  pointed?(stage: Stage, at: Point): boolean;
  /** Someone breathes on the microphone, from 0 (not at all) to 1. */
  breathed?(stage: Stage, strength: number, dt: number): void;
  /** Its composer is gone. */
  stop?(): void;
}

export const TAU = Math.PI * 2;

export const clamp = (v: number, min = 0, max = 1) =>
  Math.min(max, Math.max(min, v));

export function smooth(t: number) {
  const c = clamp(t);
  return c * c * (3 - 2 * c);
}

export const rand = (min: number, max: number) =>
  min + Math.random() * (max - min);

export const pick = <T>(list: readonly T[]) =>
  list[Math.floor(Math.random() * list.length)]!;

export function clipToComposer(ctx: CanvasRenderingContext2D, stage: Stage) {
  ctx.beginPath();
  ctx.roundRect(0, 0, stage.w, stage.h, CORNER);
  ctx.clip();
}
