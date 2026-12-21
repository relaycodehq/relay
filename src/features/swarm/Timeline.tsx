import { useState } from "react";
import { Check, ChevronLast, Clock, TriangleAlert } from "lucide-react";
import type { SwarmWorker } from "../../../shared/swarm";
import { clock, density, minute, timeRange, type Range } from "./range";
import { useWorkerLanes } from "./useWorkerLanes";
import { useScrub } from "./useScrub";

const colors = ["#ad94fa", "#50bba7", "#dd944c", "#df7ca6", "#6da9ee"];

const pixels = [
  ["0010100", "0111110", "1101011", "1111111", "0100010"],
  ["0001000", "0111110", "1101011", "0111110", "1010101"],
  ["1000001", "0111110", "1011101", "1111111", "0101010"],
  ["0100010", "1111111", "1001001", "0111110", "1100011"],
  ["0011100", "0110110", "1111111", "1011101", "0100010"],
];

export function WorkerIcon({ index }: { index: number }) {
  return (
    <svg
      aria-hidden
      width="21"
      height="15"
      viewBox="0 0 7 5"
      fill={colors[index % colors.length]}
    >
      {pixels[index % pixels.length].flatMap((line, y) =>
        [...line].map(
          (cell, x) =>
            cell === "1" && (
              <rect key={7 * y + x} x={x} y={y} width="1" height="1" />
            ),
        ),
      )}
    </svg>
  );
}

function marker(state: SwarmWorker["state"]) {
  if (state === "done") return <Check />;
  if (state === "sleeping") return <Clock />;
  if (state === "failed" || state === "stopped") return <TriangleAlert />;
  return <span />;
}

function bars(worker: SwarmWorker, range: Range, index: number) {
  const { left, right, width } = range;
  return (
    <span className="swarm-track">
      {worker.spans.map(([start, end], i) => {
        if (start > right || end < left) return null;
        const from = Math.max(start, left);
        return (
          <i
            key={i}
            style={{
              background: colors[index % colors.length],
              left: ((from - left) * 100) / width + "%",
              width: ((Math.min(end, right) - from) * 100) / width + "%",
            }}
          />
        );
      })}
    </span>
  );
}

function Zoom({
  total,
  zoom,
  change,
}: {
  total: number;
  zoom: number;
  change: (n: number) => void;
}) {
  const choices = total > 60 * minute ? [5, 15, 45, 120] : [5, 15];
  const full = zoom * minute >= total;
  return (
    <div className="swarm-zoom">
      {choices
        .filter((n) => n * minute < total)
        .map((n) => (
          <button
            type="button"
            key={n}
            aria-pressed={zoom === n}
            onClick={() => change(n)}
          >
            {n === 120 ? "2h" : n + "m"}
          </button>
        ))}
      <button
        type="button"
        aria-pressed={full}
        onClick={() => change(Infinity)}
      >
        All
      </button>
    </div>
  );
}

function Overview({
  workers,
  range,
  scrub,
  zoom,
  change,
}: {
  workers: SwarmWorker[];
  range: Range;
  scrub: ReturnType<typeof useScrub>;
  zoom: number;
  change: (n: number) => void;
}) {
  const { start, left, right, total, width, recent } = range;

  const full = width === total;
  return (
    <div className="swarm-overview">
      <time>
        {clock(start)}–{clock(start + total)}
      </time>
      <div
        className="swarm-density"
        {...scrub.controls(true)}
        role="slider"
        aria-label="Timeline window"
        tabIndex={full ? -1 : 0}
        aria-valuemin={start + width}
        aria-valuemax={start + total}
        aria-valuenow={right}
        aria-valuetext={clock(left) + " to " + clock(right)}
        aria-disabled={full}
        onKeyDown={(e) => {
          if (full) return;
          if (e.key === "ArrowLeft") scrub.seek(right - scrub.step);
          else if (e.key === "ArrowRight") scrub.seek(right + scrub.step);
          else if (e.key === "End") scrub.seek(start + total);
          else if (e.key === "Home") scrub.seek(start + width);
          else return;
          e.preventDefault();
        }}
      >
        {density(workers, range).map((height, i) => (
          <i key={i} style={{ height: height * 100 + "%" }} />
        ))}
        {!full && (
          <span
            style={{
              left: ((left - start) * 100) / total + "%",
              width: (width * 100) / total + "%",
            }}
          />
        )}
      </div>
      <button
        type="button"
        disabled={recent}
        title="Jump to latest activity"
        aria-label="Jump to latest activity"
        onClick={() => scrub.seek(start + total)}
      >
        <ChevronLast />
      </button>
      <Zoom total={total} zoom={zoom} change={change} />
    </div>
  );
}

interface Selection {
  selected?: string;
  select: (name?: string) => void;
}

function renderWorker(
  workers: SwarmWorker[],
  range: Range,
  { selected, select }: Selection,
) {
  return function row(name: string, i: number) {
    const index = workers.findIndex((w) => w.name === name);
    const worker = workers[index];
    if (!worker) return <div key={i} className="swarm-gap" />;
    return (
      <button
        type="button"
        aria-pressed={selected === name}
        onClick={() => select(name === selected ? undefined : name)}
        key={name}
        data-lane={name}
        className="swarm-row"
        title={name + " · " + worker.state}
      >
        <WorkerIcon index={index} />
        <span>{name}</span>
        {marker(worker.state)}
        {bars(worker, range, index)}
      </button>
    );
  };
}

function Ruler({ range }: { range: Range }) {
  const { left, width, total } = range;
  const label =
    total < minute
      ? (t: number) => new Date(t).toTimeString().slice(0, 8)
      : clock;

  return (
    <div className="swarm-ruler">
      {Array.from({ length: 6 }, (_, i) => (
        <time key={i}>{range.start ? label(left + (width * i) / 5) : "–"}</time>
      ))}
    </div>
  );
}

function Earlier({
  workers,
  earlier,
  selected,
  select,
}: { workers: SwarmWorker[]; earlier: SwarmWorker[] } & Selection) {
  return (
    <details>
      <summary>
        {earlier.length} earlier {earlier.length === 1 ? "worker" : "workers"}
      </summary>
      <div className="swarm-earlier">
        {earlier.map((w) => (
          <button
            type="button"
            key={w.name}
            aria-pressed={selected === w.name}
            onClick={() => select(w.name)}
          >
            <WorkerIcon index={workers.indexOf(w)} />
            {w.name}
          </button>
        ))}
      </div>
    </details>
  );
}

export function Timeline({
  workers,
  ...selection
}: { workers: SwarmWorker[] } & Selection) {
  const [end, move] = useState<number | null>(null);
  const [choice, change] = useState<number>();
  const duration = timeRange(workers, Infinity, null).total;
  const zoom = choice ?? (duration > 60 * minute ? 45 : 5);
  const range = timeRange(workers, zoom, end);
  const { visible, total, recent } = range;
  const scrub = useScrub(range, move);
  const { lanes, viewport } = useWorkerLanes(
    visible.map((w) => w.name),
    scrub.moving,
  );
  const earlier = workers.filter((w) => !visible.includes(w));
  const limit = 5;
  const row = renderWorker(workers, range, selection);
  return (
    <>
      {total > 5 * minute && (
        <Overview
          workers={workers}
          range={range}
          scrub={scrub}
          zoom={zoom}
          change={(n) => {
            change(n);
            move(null);
          }}
        />
      )}
      <div
        className="swarm-chart"
        ref={viewport}
        {...scrub.controls(false)}
        onWheel={(e) => scrub.wheel(e.shiftKey ? e.deltaY : e.deltaX)}
      >
        <Ruler range={range} />
        <div
          className="swarm-lanes"
          style={{ minHeight: 36 * Math.min(limit, workers.length) }}
        >
          {lanes.slice(0, limit).map(row)}
          {!visible.length && <p>No activity in this window</p>}
        </div>
        <div className="swarm-more">
          {lanes.length > limit && (
            <details>
              <summary>
                {lanes.slice(limit).filter(Boolean).length} more workers
              </summary>
              {lanes.slice(limit).map(row)}
            </details>
          )}
          {recent && earlier.length > 0 && (
            <Earlier workers={workers} earlier={earlier} {...selection} />
          )}
        </div>
      </div>
    </>
  );
}
