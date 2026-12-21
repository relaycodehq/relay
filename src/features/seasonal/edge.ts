export type Point = { x: number; y: number };

/** The composer's corner radius, as composer.css has it. */
export const CORNER = 20;

/** The composer's rounded outline, measured clockwise from its top left. */
export class Edge {
  readonly length: number;
  private readonly sides: number[];
  private readonly arc = (Math.PI / 2) * CORNER;

  constructor(
    private readonly w: number,
    private readonly h: number,
  ) {
    const across = w - 2 * CORNER;
    const down = h - 2 * CORNER;
    this.sides = [across, down, across, down];
    this.length = 2 * (across + down) + 4 * this.arc;
  }

  /** The point `s` along the outline, moved `out` pixels away from the composer. */
  at(s: number, out = 0): Point {
    let rest = ((s % this.length) + this.length) % this.length;
    for (let side = 0; side < 4; side++) {
      const along = this.sides[side]!;
      if (rest <= along) return this.onSide(side, rest, out);
      rest -= along;
      if (rest <= this.arc) return this.onCorner(side, rest / CORNER, out);
      rest -= this.arc;
    }
    return this.onSide(0, 0, out);
  }

  /** Draws the outline from `from` to `to` as the context's path. */
  trace(ctx: CanvasRenderingContext2D, from: number, to: number) {
    ctx.beginPath();
    for (let s = from; s < to; s += 4) {
      const p = this.at(s);
      ctx.lineTo(p.x, p.y);
    }
    const end = this.at(to);
    ctx.lineTo(end.x, end.y);
  }

  private onSide(side: number, along: number, out: number): Point {
    const { w, h } = this;
    const starts = [
      { x: CORNER, y: 0 },
      { x: w, y: CORNER },
      { x: w - CORNER, y: h },
      { x: 0, y: h - CORNER },
    ];
    const angle = (side * Math.PI) / 2;
    const start = starts[side]!;
    return {
      x: start.x + Math.cos(angle) * along + Math.sin(angle) * out,
      y: start.y + Math.sin(angle) * along - Math.cos(angle) * out,
    };
  }

  /** The corner after `side`, `turned` radians into it. */
  private onCorner(side: number, turned: number, out: number): Point {
    const { w, h } = this;
    const angle = (side * Math.PI) / 2 + turned;
    const isRight = side < 2;
    const isBottom = side === 1 || side === 2;
    return {
      x: (isRight ? w - CORNER : CORNER) + Math.sin(angle) * (CORNER + out),
      y: (isBottom ? h - CORNER : CORNER) - Math.cos(angle) * (CORNER + out),
    };
  }
}
