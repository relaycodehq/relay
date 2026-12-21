import type { Point } from "./edge";
import {
  BLEED,
  clamp,
  clipToComposer,
  pick,
  rand,
  TAU,
  type Stage,
} from "./stage";

interface Spark extends Point {
  vx: number;
  vy: number;
  life: number;
  /** The life it started with. */
  full: number;
  rgb: string;
  /** From a burst: bigger, slower to fall, with a long tail. */
  burst: boolean;
}

interface Rocket {
  from: Point;
  to: Point;
  /** Seconds until it goes. */
  wait: number;
  /** How far up it is, 0 to 1. */
  flown: number;
  shell: Shell;
}

type Shell = readonly [main: string, inner: string];

const ON_DARK = {
  sparks: ["255,214,120", "255,176,64", "255,240,200"],
  shells: [
    ["255,206,110", "255,236,190"],
    ["255,110,140", "255,190,170"],
    ["110,210,255", "200,236,255"],
    ["170,140,255", "240,170,255"],
    ["120,230,170", "230,255,190"],
  ] as Shell[],
};

const ON_LIGHT = {
  sparks: ["214,134,10", "228,104,16", "190,120,20"],
  shells: [
    ["222,140,10", "240,176,40"],
    ["220,40,90", "240,110,80"],
    ["20,130,210", "60,170,220"],
    ["120,80,220", "190,80,200"],
  ] as Shell[],
};

const colors = (stage: Stage) => (stage.dark ? ON_DARK : ON_LIGHT);

export function glow(
  c: CanvasRenderingContext2D,
  { x, y }: Point,
  r: number,
  rgb: string,
  strength: number,
) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${rgb},${strength})`);
  g.addColorStop(0.35, `rgba(${rgb},${strength * 0.42})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Rockets that burst inside the composer, and every spark in the air. */
export class Fireworks {
  private sparks: Spark[] = [];
  private rockets: Rocket[] = [];

  /** Sends `count` rockets up from `from`, spread across the composer. */
  launch(stage: Stage, from: Point, count: number) {
    const { w, h } = stage;
    const { shells } = colors(stage);
    for (let i = 0; i < count; i++)
      this.rockets.push({
        from,
        to: {
          x: w * (0.86 - (i * 0.7) / Math.max(1, count - 1)) + rand(-22, 22),
          y: rand(h * 0.26, h * 0.5),
        },
        wait: i * 0.21,
        flown: 0,
        shell: shells[i % shells.length]!,
      });
  }

  /** Throws a few short-lived sparks off `at`. */
  spit(stage: Stage, at: Point, count: number, power: number) {
    for (let i = 0; i < count; i++) {
      const angle = rand(0, TAU);
      const speed = rand(20, 95) * power;
      const life = rand(0.14, 0.42) * power;
      this.sparks.push({
        x: at.x,
        y: at.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 12,
        life,
        full: life,
        rgb: pick(colors(stage).sparks),
        burst: false,
      });
    }
  }

  draw(stage: Stage, dt: number) {
    this.drawRockets(stage, dt);
    this.drawSparks(stage, dt);
  }

  private burst({ to, shell }: Rocket) {
    const size = rand(150, 225);
    for (let i = 0; i < 120; i++) {
      const angle = rand(0, TAU);
      // A ball seen from the front: a dense rim around a full middle.
      const speed = size * Math.sqrt(1 - Math.random() ** 2.4) * rand(0.82, 1);
      const life = rand(0.8, 1.9);
      this.sparks.push({
        x: to.x,
        y: to.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life,
        full: life,
        rgb: shell[i % 3 ? 0 : 1],
        burst: true,
      });
    }
  }

  private drawRockets(stage: Stage, dt: number) {
    const { over: c } = stage;
    c.save();
    clipToComposer(c, stage);
    this.rockets = this.rockets.filter((rocket) => {
      rocket.wait -= dt;
      if (rocket.wait > 0) return true;
      rocket.flown = Math.min(1, rocket.flown + dt * 2.6);
      const { from, to, flown } = rocket;
      const eased = 1 - (1 - flown) ** 2;
      const at = {
        x: from.x + (to.x - from.x) * eased,
        y: from.y + (to.y - from.y) * eased - Math.sin(flown * Math.PI) * 14,
      };
      glow(c, at, 12, rocket.shell[0], 0.9);
      this.spit(stage, at, 1, 0.4);
      if (flown < 1) return true;
      this.burst(rocket);
      return false;
    });
    c.restore();
  }

  private drawSparks({ over: c, w, h, dark }: Stage, dt: number) {
    this.sparks = this.sparks.filter((spark) => (spark.life -= dt) > 0);
    c.save();
    // Short of the controls right above the composer.
    c.beginPath();
    c.rect(-BLEED, -10, w + BLEED * 2, h + 10 + BLEED);
    c.clip();
    c.globalCompositeOperation = dark ? "lighter" : "source-over";
    for (const spark of this.sparks) {
      const slowed = Math.exp(-(spark.burst ? 2.7 : 2.5) * dt);
      spark.vx *= slowed;
      spark.vy = spark.vy * slowed + (spark.burst ? 46 : 150) * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      const left = spark.life / spark.full;
      const isDying = spark.burst && left < 0.4;
      const twinkle = isDying ? rand(0.45, 1) : 1;
      const tail = spark.burst ? 0.2 : 0.075;
      c.strokeStyle = `rgba(${spark.rgb},${clamp(left * 1.7) * twinkle})`;
      c.lineWidth = (spark.burst ? 1.35 : 1) * (0.5 + left * 0.6);
      c.beginPath();
      c.moveTo(spark.x, spark.y);
      c.lineTo(spark.x - spark.vx * tail, spark.y - spark.vy * tail);
      c.stroke();
    }
    c.restore();
  }
}
