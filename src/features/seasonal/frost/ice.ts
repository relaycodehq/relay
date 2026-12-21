import { Edge, type Point } from "../edge";
import { TAU } from "../stage";
import { coldGlass, phaseOf, temperature, type Pane } from "./glass";
import { graphicsCard } from "./graphics-card";
import { seeded } from "./randomness";

export interface Heat extends Point {
  r: number;
  strength: number;
}

export interface Drop extends Point {
  r: number;
}

/** The start of a crystal, with the way its arms point. */
export interface Seed extends Point {
  angle: number;
}

/** The ice at one moment: how frozen, and what came of it (growth.glsl.ts). */
interface Moment {
  ice: WebGLTexture;
  trace: WebGLTexture;
  buffer: WebGLFramebuffer;
}

/** As many heats and drops as the shaders take. */
const MOST = 6;

/** What the crystals are like; found by eye. */
const CRYSTAL = {
  DX: 0.05,
  EPS: 0.01,
  dt: 0.0002,
  latent: 1.95,
  ridge: 0.045,
  noise: 0.05,
  setting: 0.06,
  loss: 0.6,
  bend: 0.06,
  drive: 0.9,
};

/** Pixels between crystals along the frame, about. */
const GAP = 34;

/** Ice on a pane of glass, growing and melting on the graphics card. */
export class Ice {
  private readonly card = graphicsCard();
  /** Cells per pixel: fine enough for a sharp display. */
  private readonly ratio = Math.min(2, Math.max(1.5, devicePixelRatio));
  private readonly cols: number;
  private readonly rows: number;
  private readonly made: WebGLTexture[] = [];
  private readonly glass: WebGLTexture;
  private readonly fog: WebGLTexture;
  private readonly flux: WebGLTexture;
  private readonly fluxBuffer: WebGLFramebuffer;
  private now: Moment;
  private next: Moment;
  private noiseSeed = 1;

  constructor(
    readonly pane: Pane,
    pattern: number,
  ) {
    const { card } = this;
    const cols = (this.cols = Math.round(pane.w * this.ratio));
    const rows = (this.rows = Math.round(pane.h * this.ratio));
    this.now = this.moment(this.seeds(pattern));
    this.next = this.moment();
    this.flux = this.keep(card.texture(cols, rows));
    this.fluxBuffer = card.target([this.flux]);
    this.fog = this.keep(card.texture(1, 1));
    const glassCols = Math.ceil(pane.w / 2);
    const glassRows = Math.ceil(pane.h / 2);
    const data = coldGlass(pane, glassCols, glassRows, pattern);
    this.glass = this.keep(card.texture(glassCols, glassRows, { data }));
  }

  /** The graphics card let go of it, as after a crash or a driver update. */
  get isLost() {
    return this.card.gl.isContextLost();
  }

  dispose() {
    const { gl } = this.card;
    for (const texture of this.made) gl.deleteTexture(texture);
    for (const buffer of [this.now.buffer, this.next.buffer, this.fluxBuffer])
      gl.deleteFramebuffer(buffer);
  }

  /** Lets it grow for `steps`, melting where it's warm. */
  grow(steps: number, heats: Heat[]) {
    const { gl, flux, grow } = this.card;
    const { cols, rows, ratio } = this;
    const heat = new Float32Array(MOST * 4);
    heats
      .slice(0, MOST)
      .forEach((one, i) =>
        heat.set(
          [one.x * ratio, one.y * ratio, one.r * ratio, one.strength],
          i * 4,
        ),
      );
    const cell = [1 / cols, 1 / rows];
    gl.viewport(0, 0, cols, rows);
    for (let i = 0; i < steps; i++) {
      const { ice, trace } = this.now;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fluxBuffer);
      flux.run({ ...CRYSTAL, ice, cell });
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.next.buffer);
      this.noiseSeed = (this.noiseSeed + 17.13) % 997;
      grow.run({
        ...CRYSTAL,
        ice,
        trace,
        flux: this.flux,
        glass: this.glass,
        cell,
        size: [cols, rows],
        seed: this.noiseSeed,
        heat,
      });
      [this.now, this.next] = [this.next, this.now];
    }
  }

  /** New crystals on glass that's clear again. */
  plant(seeds: Seed[]) {
    const { gl } = this.card;
    const { ratio, cols, rows } = this;
    const side = 7;
    const middle = 3;
    for (const seed of seeds) {
      const x = Math.round(seed.x * ratio) - middle;
      const y = Math.round(seed.y * ratio) - middle;
      if (x < 0 || y < 0 || x + side > cols || y + side > rows) continue;
      const patch = new Float32Array(side * side * 4);
      for (let i = 0; i < side * side; i++) {
        const away = Math.hypot(
          (i % side) - middle,
          Math.floor(i / side) - middle,
        );
        patch.set([away < middle ? 1 : 0, 0, seed.angle, 0], i * 4);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.now.ice);
      gl.texSubImage2D(
        gl.TEXTURE_2D,
        0,
        x,
        y,
        side,
        side,
        gl.RGBA,
        gl.FLOAT,
        patch,
      );
    }
  }

  /** A picture of it, upside down, lit from `sun`; good until the next one. */
  picture(options: {
    sun: Point;
    drops: Drop[];
    fog?: HTMLCanvasElement;
    dark: boolean;
    time: number;
  }) {
    const { gl, canvas, light } = this.card;
    const { cols, rows } = this;
    const { sun, fog } = options;
    if (canvas.width !== cols) canvas.width = cols;
    if (canvas.height !== rows) canvas.height = rows;
    if (fog) {
      gl.bindTexture(gl.TEXTURE_2D, this.fog);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fog);
    }
    for (const texture of [this.now.ice, this.now.trace]) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    const drops = new Float32Array(MOST * 4);
    options.drops
      .slice(0, MOST)
      .forEach((drop, i) => drops.set([drop.x, drop.y, drop.r, 0], i * 4));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cols, rows);
    light.run({
      ice: this.now.ice,
      trace: this.now.trace,
      glass: this.glass,
      fog: this.fog,
      foggy: fog ? 1 : 0,
      cell: [1 / cols, 1 / rows],
      size: [cols, rows],
      sun: [sun.x, sun.y],
      time: options.time,
      dark: options.dark ? 1 : 0,
      ratio: this.ratio,
      drops,
    });
    return canvas;
  }

  private moment(data?: { ice: Float32Array; trace: Float32Array }): Moment {
    const { card, cols, rows } = this;
    const make = (from?: Float32Array) =>
      this.keep(card.texture(cols, rows, { data: from, mips: true }));
    const ice = make(data?.ice);
    const trace = make(data?.trace);
    return { ice, trace, buffer: card.target([ice, trace]) };
  }

  private keep(texture: WebGLTexture) {
    this.made.push(texture);
    return texture;
  }

  /** Crystals along the frame, more of them to the right, and a few out on the glass. */
  private seeds(pattern: number) {
    const { cols, rows, pane } = this;
    const random = seeded(pattern);
    const cells = {
      ice: new Float32Array(cols * rows * 4),
      trace: new Float32Array(cols * rows * 4),
    };
    // The composer's own outline, which starts left of the pane.
    const left = 100;
    const edge = new Edge(pane.w + left, pane.h);
    for (let s = 0; s < edge.length; s += random(0.3, 1.7) * GAP) {
      const p = edge.at(s, -0.5);
      const inward = edge.at(s, -1.5);
      const right = (p.x - left) / pane.w;
      if (right < 0 || random() > 0.12 + right) continue;
      // One of its six arms points into the glass, give or take.
      const angle =
        Math.atan2(inward.y - p.y, inward.x - p.x) + random(-0.5, 0.5);
      const seed = { x: p.x - left, y: p.y, angle };
      this.sow(cells, seed, random(2, 3.6), random());
    }
    for (let i = 0, sown = 0; i < 60 && sown < 3; i++) {
      const x = random(0.25, 0.97) * pane.w;
      const y = random(16, pane.h - 16);
      const cold = temperature(pane, x, y, phaseOf(pattern));
      if (cold < 0.12 || cold > 0.62) continue;
      this.sow(cells, { x, y, angle: random(0, TAU) }, 2.6, random());
      sown++;
    }
    return cells;
  }

  private sow(
    { ice, trace }: { ice: Float32Array; trace: Float32Array },
    seed: Seed,
    r: number,
    crystal: number,
  ) {
    const { cols, rows, ratio } = this;
    const x0 = seed.x * ratio;
    const y0 = seed.y * ratio;
    for (let y = Math.floor(y0 - r); y <= y0 + r; y++)
      for (let x = Math.floor(x0 - r); x <= x0 + r; x++) {
        const isOutside = x < 0 || y < 0 || x >= cols || y >= rows;
        if (isOutside || Math.hypot(x - x0, y - y0) > r) continue;
        const i = (y * cols + x) * 4;
        ice[i] = 1;
        ice[i + 2] = seed.angle % TAU;
        trace[i + 3] = crystal;
      }
  }
}
