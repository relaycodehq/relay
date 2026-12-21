import type { Point } from "../edge";
import { rand } from "../stage";
import type { Drop } from "./ice";

type RunningDrop = Drop & { speed: number; rest: number };

/** Water that gathers where a finger melts the ice, and runs down the glass. */
export class RunningDrops {
  private drops: RunningDrop[] = [];
  private last: Point = { x: -99, y: -99 };

  get all(): Drop[] {
    return this.drops;
  }

  /** A finger went to `at`; now and then a drop comes of it. */
  touched(at: Point) {
    if (Math.hypot(at.x - this.last.x, at.y - this.last.y) < 26) return;
    this.last = at;
    if (this.drops.length >= 3 || Math.random() < 0.5) return;
    this.drops.push({
      x: at.x + rand(-8, 8),
      y: at.y + 6,
      r: rand(1.6, 2.6),
      speed: 0,
      rest: rand(0.3, 1),
    });
  }

  run(dt: number, bottom: number) {
    for (const drop of this.drops) {
      drop.rest -= dt;
      if (drop.rest > 0) continue;
      drop.speed = Math.min(drop.speed + 90 * dt, 46);
      drop.y += drop.speed * dt;
      drop.x += Math.sin(drop.y * 0.21 + drop.r * 9) * 9 * dt;
      // Drops run in fits and starts.
      if (Math.random() < dt * 1.6) {
        drop.rest = rand(0.15, 0.6);
        drop.speed = 0;
      }
    }
    this.drops = this.drops.filter((drop) => drop.y < bottom + 4);
  }
}
