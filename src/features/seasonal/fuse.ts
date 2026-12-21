import type { Point } from "./edge";
import { Fireworks, glow } from "./fireworks";
import { rand, type Scene, type Stage } from "./stage";

/** Pixels a second the fuse burns by itself. */
const SMOULDER = 20;

/**
 * A fuse laid along the composer's edge. Typing burns it down faster, sending
 * sets off the fireworks, and so does its end.
 */
export class Fuse implements Scene {
  readonly warmUp = 5;
  private fireworks = new Fireworks();
  /** How far along the edge the spark is. */
  private burnt = 0;
  private speed = SMOULDER;
  /** How far a new fuse has faded in, 0 to 1. */
  private laid = 1;

  draw(stage: Stage, dt: number) {
    const { edge } = stage;
    this.speed += (SMOULDER - this.speed) * Math.min(1, dt * 2.6);
    this.burnt += this.speed * dt;
    this.laid = Math.min(1, this.laid + dt * 0.8);
    const spark = edge.at(this.burnt);
    if (this.burnt >= edge.length) {
      this.fireworks.launch(stage, { x: spark.x, y: spark.y + 6 }, 2);
      this.burnt = 0;
      this.laid = 0;
    }
    this.drawCord(stage);
    this.drawEmbers(stage);
    this.drawSpark(stage, spark, dt);
    this.fireworks.draw(stage, dt);
  }

  typed() {
    this.speed = Math.min(260, this.speed + 90);
  }

  sent(stage: Stage) {
    const { w, h, send } = stage;
    const from = send ?? { x: w - 28, y: h - 28 };
    this.fireworks.launch(stage, from, w > 520 ? 5 : 3);
  }

  /** The cord still to burn, with its twist. */
  private drawCord({ over: c, edge, dark }: Stage) {
    c.globalAlpha = this.laid;
    edge.trace(c, this.burnt, edge.length);
    c.strokeStyle = dark ? "#6d5636" : "#a88250";
    c.lineWidth = 3;
    c.stroke();
    c.beginPath();
    const first = Math.ceil(this.burnt / 5) * 5;
    for (let s = first; s < edge.length - 2; s += 5) {
      const a = edge.at(s, 1.4);
      const b = edge.at(s + 2.6, -1.4);
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
    }
    c.strokeStyle = dark ? "#c7a469" : "#ecd09a";
    c.lineWidth = 1.1;
    c.stroke();
    c.globalAlpha = 1;
  }

  /** What has burnt: ash, still glowing right behind the spark. */
  private drawEmbers({ over: c, edge, dark }: Stage) {
    edge.trace(c, 0, this.burnt);
    c.strokeStyle = dark ? "#4a4643" : "#b9b0a8";
    c.lineWidth = 1.2;
    c.stroke();
    const pieces = 30;
    const long = Math.min(this.burnt, 150) / pieces;
    for (let i = 0; i < pieces; i++) {
      const from = this.burnt - long * (i + 1);
      const heat = (1 - i / pieces) ** 2;
      const green = Math.round(90 + heat * 130);
      const blue = Math.round(30 + heat * 80);
      edge.trace(c, from, from + long + 0.5);
      c.strokeStyle = `rgba(255,${green},${blue},${heat})`;
      c.lineWidth = 1.2 + heat * 1.6;
      c.stroke();
    }
  }

  private drawSpark(stage: Stage, at: Point, dt: number) {
    const flicker = (stage.dark ? 0.26 : 0.3) + rand(0, 0.05);
    glow(stage.under, at, 100, "255,170,70", flicker);
    glow(stage.over, at, 17, "255,196,90", 0.85);
    glow(stage.over, at, 5, "255,255,235", 1);
    if (!dt) return;
    const isRushing = this.speed > 45;
    this.fireworks.spit(stage, at, isRushing ? 4 : 2, isRushing ? 1.15 : 0.85);
  }
}
