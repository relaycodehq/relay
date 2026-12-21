import type { Point } from "../edge";
import { rand, TAU, type Scene, type Stage } from "../stage";
import { Fog } from "./fog";
import { frostedFrom, type Pane } from "./glass";
import { Ice, type Heat, type Seed } from "./ice";
import { RunningDrops } from "./running-drops";

/** Steps of growth a second: quick while it first freezes over, then creeping. */
const PACE = { first: 1500, after: 420, firstFor: 2.4 };
/** Steps until new ice is done, until it's back after a breath, and after a touch. */
const GROWN = { new: 4600, breathedOn: 4200, touched: 2600 };
/** Seconds a sent message warms the glass, and the glass stays clear after it. */
const SENT = { warm: 1.1, clear: 0.9 };
/** Seconds of steady breathing until it reaches as far as it goes. */
const BREATHED_OUT = 2.2;
/** Seconds a finger stays warm where it stopped. */
const TOUCH = 0.35;

/** What the last composer left behind: the next one goes on with it. */
let spare: { ice: Ice; left: number } | undefined;

/**
 * Frost creeping in from the composer's right edge: real crystals, that a
 * finger melts and a sent message clears for a new pattern. Breath on the
 * microphone melts them too, and leaves fog to draw in until it freezes over.
 */
export class Frost implements Scene {
  readonly warmUp = 0;
  readonly stillAfter = 5;
  private ice?: Ice;
  private isUnsupported = false;
  /** Steps of growth to go, and seconds since the last start. */
  private left = 0;
  private age = 0;
  private startsOver = false;
  /** Seconds since a message was sent, until the glass has its new pattern. */
  private sentFor?: number;
  private finger?: Point & { warmFor: number };
  /** Seconds of the breath on the glass, and since it stopped. */
  private breathedFor = 0;
  private sinceBreath = 0;
  private breath = 0;
  private mic: Point = { x: 0, y: 0 };
  private readonly fog = new Fog();
  private readonly drops = new RunningDrops();
  private sun?: Point;

  get isAtRest() {
    if (this.isUnsupported) return true;
    const isChanging = !this.ice || this.left > 0 || this.sentFor !== undefined;
    const isWet = this.fog.isThere || this.drops.all.length > 0;
    return !isChanging && !isWet && !this.breathedFor && !this.finger;
  }

  draw(stage: Stage, dt: number) {
    const ice = this.iceFor(stage);
    if (!ice) return;
    this.age += dt;
    this.dryBreath(ice, dt);
    this.drops.run(dt, ice.pane.h);
    this.fog.dry(dt);
    const heats = this.heats(stage, ice, dt);
    if (heats.length) this.left = Math.max(this.left, GROWN.touched);
    const pace = this.age < PACE.firstFor ? PACE.first : PACE.after;
    const steps = Math.min(this.left, Math.round(pace * dt));
    if (steps) ice.grow(steps, heats);
    this.left -= steps;
    this.show(stage, ice, dt);
  }

  begun() {
    this.startsOver = true;
  }

  sent() {
    this.sentFor = 0;
    this.age = 0;
  }

  pointed(stage: Stage, at: Point) {
    const isOnGlass =
      at.x > frostedFrom(stage.w) &&
      at.x < stage.w &&
      at.y > 0 &&
      at.y < stage.h;
    if (!this.ice || !isOnGlass) {
      this.fog.wipe(undefined);
      return false;
    }
    const spot = onPane(stage, this.ice.pane, at);
    this.finger = { ...spot, warmFor: TOUCH };
    this.fog.wipe(spot);
    this.drops.touched(spot);
    return true;
  }

  breathed(stage: Stage, strength: number, dt: number) {
    this.breath = strength > 0.05 ? strength : 0;
    if (!this.breath || !this.ice) return;
    this.mic = onPane(stage, this.ice.pane, stage.mic);
    this.breathedFor += dt;
    this.sinceBreath = 0;
    this.fog.breathe(this.mic, this.reach() * 1.25, this.breath);
  }

  stop() {
    if (!this.ice) return;
    spare?.ice.dispose();
    spare = { ice: this.ice, left: this.left };
    this.ice = undefined;
  }

  /** The ice on this composer; it stretches with it until it grows anew. */
  private iceFor(stage: Stage) {
    if (this.isUnsupported) return undefined;
    const isUsable = this.ice && !this.ice.isLost && !this.startsOver;
    if (isUsable) return this.ice;
    if (spare && !spare.ice.isLost && !this.startsOver) {
      this.ice = spare.ice;
      this.left = spare.left;
      spare = undefined;
      this.age = PACE.firstFor;
      this.fog.size(this.ice.pane.w, this.ice.pane.h);
      return this.ice;
    }
    this.startsOver = false;
    this.freezeOver(stage);
    return this.ice;
  }

  private freezeOver({ w, h, floor }: Stage) {
    this.ice?.dispose();
    this.ice = undefined;
    const pane = { w: w - frostedFrom(w), h, floor };
    try {
      this.ice = new Ice(pane, Math.floor(rand(1, 1e6)));
    } catch (error) {
      console.warn("The composer goes without frost:", error);
      this.isUnsupported = true;
      return;
    }
    this.left = GROWN.new;
    this.age = 0;
    this.breathedFor = 0;
    this.fog.size(pane.w, pane.h);
  }

  private heats(stage: Stage, ice: Ice, dt: number): Heat[] {
    const heats: Heat[] = [];
    if (this.sentFor !== undefined) {
      this.sentFor += dt;
      if (this.sentFor < SENT.warm) {
        const from = onPane(stage, ice.pane, stage.send ?? stage.mic);
        heats.push({ ...from, r: 40 + this.sentFor * 760, strength: 1.4 });
      } else if (this.sentFor > SENT.warm + SENT.clear) {
        this.sentFor = undefined;
        this.startsOver = true;
      }
    }
    if (this.breath)
      heats.push({
        ...this.mic,
        r: this.reach(),
        strength: 0.35 + this.breath,
      });
    if (this.finger) {
      heats.push({ ...this.finger, r: 17, strength: 0.9 });
      this.finger.warmFor -= dt;
      if (this.finger.warmFor <= 0) this.finger = undefined;
    }
    for (const drop of this.drops.all)
      heats.push({ ...drop, r: drop.r * 1.3, strength: 0.6 });
    return heats;
  }

  /** How far the breath has spread. */
  private reach() {
    return 40 + 120 * Math.min(1, this.breathedFor / BREATHED_OUT);
  }

  /** A moment after a breath, new crystals start where it cleared the glass. */
  private dryBreath(ice: Ice, dt: number) {
    if (!this.breathedFor || this.breath) return;
    this.sinceBreath += dt;
    if (this.sinceBreath < 1.1) return;
    ice.plant(this.seedsInFog(ice.pane));
    this.breathedFor = 0;
    this.age = 0;
    this.left = GROWN.breathedOn;
  }

  private seedsInFog({ w, h }: Pane): Seed[] {
    const r = this.reach() * 0.75;
    const seeds: Point[] = [];
    for (let i = 0; i < 5; i++)
      seeds.push({ x: this.mic.x + rand(-r, r), y: h - 3 });
    for (let i = 0; i < 4; i++) seeds.push({ x: w - 3, y: rand(20, h - 20) });
    for (let i = 0; i < 3; i++)
      seeds.push({
        x: this.mic.x + rand(-r, r) * 0.7,
        y: rand(h * 0.35, h * 0.8),
      });
    return seeds.map((seed) => ({ ...seed, angle: rand(0, TAU) }));
  }

  private show(stage: Stage, ice: Ice, dt: number) {
    const { w, h, under: c } = stage;
    const { pane } = ice;
    // The light follows the finger, and stays where it was left.
    this.sun ??= { x: pane.w * 0.45, y: pane.h * 0.3 };
    if (this.finger) {
      const pull = Math.min(1, dt * 3);
      this.sun.x += (this.finger.x - this.sun.x) * pull;
      this.sun.y += (this.finger.y - this.sun.y) * pull;
    }
    const picture = ice.picture({
      sun: this.sun,
      drops: this.drops.all,
      fog: this.fog.isThere ? this.fog.canvas : undefined,
      dark: stage.dark,
      time: stage.time,
    });
    const from = frostedFrom(w);
    c.save();
    c.translate(0, h);
    c.scale(1, -1);
    c.drawImage(picture, from, 0, w - from, h);
    c.restore();
  }
}

/** Where `at` on the composer lies on the pane, which is stretched over it. */
function onPane({ w, h }: Stage, pane: Pane, at: Point): Point {
  const from = frostedFrom(w);
  return {
    x: ((at.x - from) / (w - from)) * pane.w,
    y: (at.y / h) * pane.h,
  };
}
