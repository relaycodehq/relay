import { afterEach, expect, it, vi } from "vitest";
import { MachineLoads } from "./machine-load";

const read = vi.hoisted(() => ({ cpu: 0, free: 0 }));
vi.mock("../perf/snapshot", () => ({
  MachineCpu: class {
    read = () => ++read.cpu;
  },
  freeMbNow: async () => ++read.free,
}));

afterEach(() => void vi.useRealTimers());

it("reads the CPU once for windows asking together, and memory less often", async () => {
  vi.useFakeTimers();
  const loads = new MachineLoads();
  const [one, other] = await Promise.all([loads.read(), loads.read()]);
  expect(other).toEqual(one);
  expect(read).toEqual({ cpu: 1, free: 1 });
  for (let second = 1; second <= 4; second++) {
    vi.advanceTimersByTime(1000);
    expect((await loads.read()).cpu).toBe(1 + second);
  }
  expect(read.free).toBe(2);
});
