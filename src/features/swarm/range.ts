import type { SwarmWorker } from "../../../shared/swarm";
export const minute = 60000;

export function timeRange(
  workers: SwarmWorker[],
  zoom: number,
  end: number | null,
) {
  let start = Infinity;
  let latest = 0;
  for (const w of workers) {
    for (const [a, b] of w.spans) {
      start = Math.min(start, a);
      latest = Math.max(latest, b);
    }
  }
  if (!Number.isFinite(start)) start = 0;
  const total = Math.max(1000, latest - start);
  const width = Math.min(total, zoom * minute);
  const right = Math.max(
    start + width,
    Math.min(end ?? start + total, start + total),
  );
  const left = right - width;
  const recent = right === start + total;
  const visible = workers.filter((w) => {
    if (
      recent &&
      (!w.spans.length || w.state === "running" || w.state === "failed")
    )
      return true;
    return w.spans.some(([a, b]) => b >= left && a <= right);
  });
  if (recent) visible.sort((a, b) => priority(a) - priority(b));
  return { start, total, width, left, right, recent, visible };
}

function priority(worker: SwarmWorker) {
  if (worker.state === "failed") return 0;
  if (worker.state === "running") return 1;
  return 2;
}

export type Range = ReturnType<typeof timeRange>;

export function density(workers: SwarmWorker[], { start, total }: Range) {
  const bins = Array.from({ length: 30 }, (_, i) => {
    const from = start + (total * i) / 30;
    const to = start + (total * (i + 1)) / 30;
    return workers.filter((w) => w.spans.some(([a, b]) => b >= from && a <= to))
      .length;
  });
  const max = Math.max(1, ...bins);
  return bins.map((n) => n / max);
}

export const clock = (time: number) =>
  new Date(time).toTimeString().slice(0, 5);
