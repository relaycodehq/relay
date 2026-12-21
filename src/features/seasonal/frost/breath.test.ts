import { expect, it } from "vitest";
import { BreathEar } from "./breath";
import { seeded } from "./randomness";

const RATE = 48_000;
const WINDOW = 2048;
type Sound = (at: number) => number;

const random = seeded(3);
const white = () => random(-1, 1);

/** White noise with its top taken off, as breath sounds. */
function softNoise(loud: number): Sound {
  let low = 0;
  return () => (low += (white() - low) * 0.08) * loud * 4;
}

const quietRoom: Sound = () => white() * 0.0005;

const voice: Sound = (at) => {
  const pitch = 2 * Math.PI * 140 * at;
  let sum = 0;
  for (let n = 1; n < 12; n++) sum += Math.sin(pitch * n) / n;
  return sum * 0.15;
};

/** How hard it hears breathing at most, after a second of quiet room. */
function heard(sound: Sound, seconds: number, ear = new BreathEar()) {
  let most = 0;
  const listen = (to: Sound, long: number, note: boolean) => {
    for (let at = 0; at < long; at += 0.05) {
      const samples = Float32Array.from({ length: WINDOW }, (_, i) =>
        to(at + i / RATE),
      );
      const strength = ear.hear(samples, RATE, 0.05);
      if (note) most = Math.max(most, strength);
    }
  };
  listen(quietRoom, 1, false);
  listen(sound, seconds, true);
  return most;
}

it("hears a breath, soft or right into the microphone", () => {
  expect(heard(softNoise(0.03), 1.5)).toBeGreaterThan(0.2);
  expect(heard(softNoise(0.4), 1.5)).toBeGreaterThan(0.8);
});

it("doesn't take a voice for breath", () => {
  expect(heard(voice, 3)).toBe(0);
});

it("doesn't take a long s for breath", () => {
  expect(heard(() => white() * 0.2, 1.5)).toBe(0);
});

it("doesn't take a key or a cough for breath", () => {
  expect(heard(softNoise(0.3), 0.2)).toBe(0);
});

it("takes a fan that's always on for the room", () => {
  const ear = new BreathEar();
  const fan = softNoise(0.05);
  const samples = () => Float32Array.from({ length: WINDOW }, (_, i) => fan(i));
  let most = 0;
  for (let i = 0; i < 100; i++)
    most = Math.max(most, ear.hear(samples(), RATE, 0.05));
  expect(most).toBe(0);
});
