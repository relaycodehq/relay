import { expect, it } from "vitest";
import { Edge } from "./edge";
import { Snow } from "./snow";
import type { Stage } from "./stage";

/** A canvas that takes every call and draws nothing. */
const blank = new Proxy({} as CanvasRenderingContext2D, {
  get: () => () => ({ addColorStop: () => {} }),
  set: () => true,
});

const stage: Stage = {
  w: 800,
  h: 150,
  dark: true,
  under: blank,
  over: blank,
  edge: new Edge(800, 150),
  send: { x: 772, y: 122, r: 16 },
  mic: { x: 735, y: 122 },
  floor: 102,
  time: 0,
};

function play(snow: Snow, seconds: number) {
  for (let t = 0; t < seconds; t += 0.05) snow.draw(stage, 0.05);
}

const pokeTheDrift = (snow: Snow) => snow.pointed(stage, { x: 400, y: 0 });

it("lies still in a thread that's opened", () => {
  const snow = new Snow();
  play(snow, 0.1);
  expect(snow.isAtRest).toBe(true);
  expect(pokeTheDrift(snow)).toBe(true);
});

it("snows on a new prompt until it's all there, then stops", () => {
  const snow = new Snow();
  snow.begun();
  play(snow, 0.1);
  expect(pokeTheDrift(snow)).toBe(false);
  play(snow, 5);
  expect(snow.isAtRest).toBe(false);
  play(snow, 8);
  expect(snow.isAtRest).toBe(true);
  expect(pokeTheDrift(snow)).toBe(true);
});

it("comes down with a sent message and is back once it stops", () => {
  const snow = new Snow();
  play(snow, 0.1);
  snow.sent(stage);
  play(snow, 1);
  expect(snow.isAtRest).toBe(false);
  play(snow, 13);
  expect(snow.isAtRest).toBe(true);
  expect(pokeTheDrift(snow)).toBe(true);
});

it("leaves what the pointer knocked off until the next send", () => {
  const snow = new Snow();
  play(snow, 0.1);
  for (let i = 0; i < 5; i++) pokeTheDrift(snow);
  play(snow, 20);
  expect(snow.isAtRest).toBe(true);
  expect(pokeTheDrift(snow)).toBe(false);
});
