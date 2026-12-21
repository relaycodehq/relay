import { CORNER, type Point } from "./edge";
import {
  clamp,
  clipToComposer,
  pick,
  rand,
  smooth,
  TAU,
  type Scene,
  type Stage,
} from "./stage";

/** The snow's depth is kept for every 2px of the top edge. */
const COL = 2;
const DEEPEST = 10;
/** How far from the right edge snow still falls, clear of what's being read. */
const FLURRY = 190;
/** How near the pointer has to come to knock snow off. */
const REACH = 12;
/** Seconds it snows for, enough for all of it to be back. */
const SNOWFALL = 9;
/** The arc of the Send button that holds snow, in radians. */
const CAP_FROM = -2.62;
const CAP_LONG = 2.1;

interface Clump {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
}

/** Slow wandering between -1 and 1. */
const wander = (x: number) =>
  (Math.sin(x) + Math.sin(x * 2.17 + 1.3) * 0.6 + Math.sin(x * 4.3 + 4) * 0.3) /
  1.9;

/** How deep the snow gets at `x` when nobody disturbs it. */
const undisturbed = (x: number, w: number) =>
  DEEPEST *
  (0.62 + 0.38 * wander(x * 0.021)) *
  smooth((x - 5) / 34) *
  smooth((w - 5 - x) / 34);

/** The composer's top edge at `x`, which drops away in the corners. */
function topEdge(x: number, w: number) {
  const into = Math.max(0, CORNER - x, x - (w - CORNER));
  return CORNER - Math.sqrt(Math.max(0, CORNER * CORNER - into * into));
}

/**
 * Snow lying on the composer's top edge and Send button. The pointer knocks it
 * off and sending brings the lot down. It snows for a moment after a send and
 * on a new prompt, until it's all back, and then holds still.
 */
export class Snow implements Scene {
  readonly warmUp = 0;
  private depth = new Float32Array(0);
  private startsBare = false;
  private clumps: Clump[] = [];

  private flakes = Array.from({ length: 34 }, () => ({
    /** From the right edge, 0 to 1. */
    x: Math.random() ** 1.5,
    y: Math.random(),
    near: Math.random(),
    sway: rand(0, TAU),
  }));

  /** How far an avalanche has come from the right. */
  private slide?: number;
  /** How much of the Send button's snow is there, 0 to 1. */
  private cap = 1;
  /** Seconds of snowfall to go. */
  private snowfall = 0;
  /** How thick the snow falls, 0 to 1. */
  private flurry = 0;

  get isAtRest() {
    const isFalling = this.snowfall > 0 || this.flurry > 0;
    return !isFalling && !this.clumps.length && this.slide === undefined;
  }

  draw(stage: Stage, dt: number) {
    this.layOut(stage);
    if (this.snowfall > 0) this.settle(stage, dt);
    const turning = this.snowfall > 0 ? dt / 0.8 : -dt / 1.6;
    this.flurry = clamp(this.flurry + turning);
    if (this.slide !== undefined) this.avalanche(stage, dt);
    this.drawFlakes(stage, dt);
    this.drawDrift(stage);
    this.drawCap(stage);
    this.drawClumps(stage, dt);
  }

  pointed({ w, send }: Stage, { x, y }: Point) {
    const isAtCap =
      !!send &&
      this.cap > 0.3 &&
      Math.hypot(x - send.x, y - (send.y - send.r)) < REACH;
    if (isAtCap) this.dropCap(send);
    const deep = this.depth[Math.round(x / COL)] ?? 0;
    const top = topEdge(x, w);
    const isAtDrift = deep > 1 && y > top - deep - 4 && y < top + 7;
    if (isAtDrift) this.knockOff(x, w);
    return isAtCap || isAtDrift;
  }

  begun() {
    this.startsBare = true;
    this.cap = 0;
    this.snowfall = SNOWFALL;
  }

  sent({ send }: Stage) {
    this.slide = 0;
    this.snowfall = SNOWFALL;
    if (send) this.dropCap(send);
  }

  /** Clears the drift around `x`, most of it right under the pointer. */
  private knockOff(x: number, w: number) {
    const middle = Math.round(x / COL);
    for (let i = middle - REACH; i <= middle + REACH; i++) {
      const deep = this.depth[i];
      if (deep === undefined) continue;
      const left = deep * (1 - 0.9 * Math.exp(-((i - middle) ** 2) / 34));
      this.depth[i] = left;
      if (deep - left > rand(0.5, 6))
        this.shake(i * COL, topEdge(i * COL, w) + 2, 0.8);
    }
  }

  private dropCap(send: NonNullable<Stage["send"]>) {
    this.cap = 0;
    for (let i = 0; i < 14; i++)
      this.shake(send.x + rand(-12, 12), send.y - send.r, 1.4);
  }

  /** Full to begin with, except on a new prompt; a composer that changes width keeps its snow. */
  private layOut({ w }: Stage) {
    const cols = Math.ceil(w / COL);
    const before = this.depth;
    if (before.length === cols) return;
    this.depth = Float32Array.from({ length: cols }, (_, i) => {
      if (before.length) return before[Math.floor((i * before.length) / cols)]!;
      return this.startsBare ? 0 : undisturbed(i * COL, w);
    });
  }

  private settle({ w }: Stage, dt: number) {
    this.snowfall -= dt;
    const back = Math.min(1, dt * 0.5);
    this.depth.forEach((deep, i) => {
      this.depth[i] = deep + (undisturbed(i * COL, w) - deep) * back;
    });
    this.cap += (1 - this.cap) * back;
  }

  /** The snow lets go from the Send button's side to the other. */
  private avalanche({ w }: Stage, dt: number) {
    const before = w - (this.slide ?? 0);
    const now = before - dt * 1500;
    const first = Math.max(0, Math.floor(now / COL));
    for (let i = first; i < Math.min(this.depth.length, before / COL); i++) {
      if (this.depth[i]! > 1.5) {
        this.shake(i * COL, pick([1, 3, 5]), 1.2);
        if (i % 2) this.shake(i * COL, 2, 2);
      }
      this.depth[i] = 0;
    }
    this.slide = now < 0 ? undefined : w - now;
  }

  private shake(x: number, y: number, power: number) {
    this.clumps.push({
      x,
      y,
      vx: rand(-18, 18) * power,
      vy: rand(-22, 12) * power,
      r: rand(0.7, 2.6),
      life: rand(0.8, 1.6),
    });
  }

  private drawFlakes({ under: c, w, h, dark, time }: Stage, dt: number) {
    if (!this.flurry) return;
    c.fillStyle = dark ? "#dce9ff" : "#7fa3d6";
    for (const flake of this.flakes) {
      flake.y += (dt * (9 + flake.near * 20)) / h;
      if (flake.y > 1.04) {
        flake.y = -0.04;
        flake.x = Math.random() ** 1.5;
      }
      const sway = Math.sin(time * 0.7 + flake.sway) * (4 + flake.near * 7);
      const x = w - flake.x * Math.min(FLURRY, w * 0.4) + sway;
      const isIn = smooth(flake.y * 7) * smooth((1 - flake.y) * 5);
      const fade = this.flurry * isIn * smooth((1 - flake.x) * 3);
      c.globalAlpha = fade * (0.13 + flake.near * 0.4);
      c.beginPath();
      c.arc(x, flake.y * h, 0.7 + flake.near * 1.5, 0, TAU);
      c.fill();
    }
    c.globalAlpha = 1;
  }

  private drawDrift(stage: Stage) {
    const { over: c, dark } = stage;
    const g = c.createLinearGradient(0, -DEEPEST, 0, 6);
    g.addColorStop(0, dark ? "#ffffff" : "#f4f9ff");
    g.addColorStop(0.55, dark ? "#e6eefb" : "#d8e6f8");
    g.addColorStop(1, dark ? "#a9bddd" : "#9fb9de");
    c.save();
    c.shadowColor = dark ? "#0008" : "#5878a855";
    c.shadowBlur = 3;
    c.shadowOffsetY = 1.5;
    c.fillStyle = g;
    this.traceDrift(stage);
    c.fill();
    c.restore();
    this.drawGlints(stage);
  }

  private traceDrift({ over: c, w }: Stage) {
    const { depth } = this;
    const last = depth.length - 4;
    c.beginPath();
    c.moveTo(6, topEdge(6, w));
    for (let i = 3; i <= last; i++) {
      const around = depth.subarray(i - 2, i + 3);
      const deep = around.reduce((sum, d) => sum + d, 0) / around.length;
      c.lineTo(i * COL, topEdge(i * COL, w) - deep);
    }
    // Back along the underside, which hangs over the edge in soft drips.
    for (let i = last; i >= 3; i--) {
      const x = i * COL;
      const drip =
        2.2 + 3.6 * Math.max(0, wander(x * 0.085 + 2)) + 1.2 * wander(x * 0.24);
      c.lineTo(x, topEdge(x, w) + drip * clamp(depth[i]! / 4));
    }
    c.closePath();
  }

  private drawGlints({ over: c, w, dark, time }: Stage) {
    for (let i = 0; i < w / 26; i++) {
      const x = (i * 97.3 + 31) % w;
      const deep = this.depth[Math.floor(x / COL)] ?? 0;
      const bright = Math.sin(time * 1.3 + i * 2.4) ** 12;
      if (deep < 3 || bright < 0.1) continue;
      const y = topEdge(x, w) - deep * 0.45;
      c.fillStyle = dark
        ? `rgba(255,255,255,${bright})`
        : `rgba(90,140,210,${bright})`;
      c.fillRect(x - 0.4, y - 2, 0.8, 4);
      c.fillRect(x - 2, y - 0.4, 4, 0.8);
    }
  }

  private drawCap({ over: c, send, dark }: Stage) {
    if (!send || this.cap < 0.05) return;
    const steps = 30;
    c.beginPath();
    for (let i = 0; i <= steps; i++) {
      const angle = CAP_FROM + (i / steps) * CAP_LONG;
      const r = send.r + Math.sin((i / steps) * Math.PI) * 3.6 * this.cap;
      c.lineTo(send.x + Math.cos(angle) * r, send.y + Math.sin(angle) * r);
    }
    for (let i = steps; i >= 0; i--) {
      const angle = CAP_FROM + (i / steps) * CAP_LONG;
      const drip = 2.4 + Math.sin(angle * 9) * 1.1;
      const r = send.r - Math.sin((i / steps) * Math.PI) * drip * this.cap;
      c.lineTo(send.x + Math.cos(angle) * r, send.y + Math.sin(angle) * r);
    }
    c.closePath();
    c.fillStyle = dark ? "#edf4ff" : "#dbe8f9";
    c.fill();
  }

  private drawClumps(stage: Stage, dt: number) {
    const { over: c, dark } = stage;
    this.clumps = this.clumps.filter((clump) => (clump.life -= dt) > 0);
    c.save();
    clipToComposer(c, stage);
    c.fillStyle = dark ? "#eef4ff" : "#a9c2e6";
    for (const clump of this.clumps) {
      clump.vy += 300 * dt;
      clump.vx *= 1 - dt;
      clump.x += clump.vx * dt;
      clump.y += clump.vy * dt;
      c.globalAlpha = clamp(clump.life * 2) * 0.9;
      c.beginPath();
      c.arc(clump.x, clump.y, clump.r * clamp(0.4 + clump.life), 0, TAU);
      c.fill();
    }
    c.restore();
  }
}
