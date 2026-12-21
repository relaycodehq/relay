import type { Point } from "../edge";
import { clamp } from "../stage";

/** Fog is soft, so it's kept at half size. */
const SCALE = 0.5;

/**
 * Breath on the glass: it spreads from where it's breathed, a finger draws in
 * it, and it's gone again after a while.
 */
export class Fog {
  readonly canvas = document.createElement("canvas");
  /** Seconds until the last of it is gone. */
  private left = 0;
  private fadeDue = 0;
  private finger?: Point;

  private readonly c = this.canvas.getContext("2d", {
    willReadFrequently: true,
  })!;

  get isThere() {
    return this.left > 0;
  }

  size(w: number, h: number) {
    this.canvas.width = Math.ceil(w * SCALE);
    this.canvas.height = Math.ceil(h * SCALE);
    this.c.scale(SCALE, SCALE);
    this.c.lineCap = this.c.lineJoin = "round";
    this.left = 0;
  }

  breathe(at: Point, r: number, strength: number) {
    const { c } = this;
    const g = c.createRadialGradient(at.x, at.y, r * 0.15, at.x, at.y, r);
    g.addColorStop(0, `rgba(255,255,255,${0.16 * strength})`);
    g.addColorStop(0.6, `rgba(255,255,255,${0.1 * strength})`);
    g.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = g;
    c.fillRect(at.x - r, at.y - r, r * 2, r * 2);
    this.left = 11;
  }

  /** Follows the finger, wiping where it goes. */
  wipe(to: Point | undefined) {
    const from = this.finger;
    this.finger = to && { ...to };
    if (!to || !from || !this.isThere) return;
    const { c } = this;
    c.globalCompositeOperation = "destination-out";
    c.strokeStyle = "rgba(0,0,0,.85)";
    c.lineWidth = 9;
    c.shadowColor = "#000";
    c.shadowBlur = 2;
    c.beginPath();
    c.moveTo(from.x, from.y);
    c.lineTo(to.x, to.y + 0.01);
    c.stroke();
    c.shadowBlur = 0;
    c.globalCompositeOperation = "source-over";
  }

  /** Dries slowly at first, then all at once. */
  dry(dt: number) {
    if (!this.isThere) return;
    this.left -= dt;
    this.fadeDue += dt;
    if (this.fadeDue < 0.1) return;
    this.fadeDue = 0;
    const { c } = this;
    const fade = clamp(0.012 + (7 - this.left) * 0.012, 0.012, 0.09);
    c.globalCompositeOperation = "destination-out";
    c.fillStyle = `rgba(0,0,0,${fade})`;
    c.fillRect(0, 0, this.canvas.width / SCALE, this.canvas.height / SCALE);
    c.globalCompositeOperation = "source-over";
    if (this.left <= 0)
      c.clearRect(0, 0, this.canvas.width / SCALE, this.canvas.height / SCALE);
  }
}
