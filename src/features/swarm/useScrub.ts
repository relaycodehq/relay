import { useEffect, useRef, useState, type PointerEvent } from "react";
import { minute, type Range } from "./range";

export function useScrub(range: Range, move: (time: number | null) => void) {
  const { start, width, total, left, right } = range;
  const drag = useRef<{
    x: number;
    right: number;
    ratio: number;
    pointer: number;
  } | null>(null);
  const [moving, setMoving] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function seek(end: number) {
    move(end >= start + total - 1 ? null : Math.max(start + width, end));
  }

  function begin(e: PointerEvent<HTMLElement>, overview: boolean) {
    if (e.button !== 0 || width === total) return;
    const target = e.target as HTMLElement;
    const track = overview ? e.currentTarget : target.closest(".swarm-track");
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const point = start + ((e.clientX - rect.left) * total) / rect.width;
    let anchor = right;
    if (overview && (point < left || point > right)) {
      anchor = Math.min(
        start + total,
        Math.max(start + width, point + width / 2),
      );
      seek(anchor);
    }
    window.clearTimeout(timer.current);
    drag.current = {
      x: e.clientX,
      right: anchor,
      ratio: (overview ? total : -width) / rect.width,
      pointer: e.pointerId,
    };
    if (overview) e.currentTarget.setPointerCapture(e.pointerId);
  }

  function pan(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (!e.buttons) return finish();
    const delta = e.clientX - d.x;
    if (!moving && Math.abs(delta) < 3) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setMoving(true);
    seek(d.right + delta * d.ratio);
  }

  function finish() {
    drag.current = null;
    setMoving(false);
  }

  function wheel(delta: number) {
    if (!delta || width === total) return;
    setMoving(true);
    seek(right + (delta * width) / 360);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(finish, 140);
  }

  function controls(overview: boolean) {
    return {
      onPointerDown: (e: PointerEvent<HTMLElement>) => begin(e, overview),
      onPointerMove: pan,
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
    };
  }

  return { moving, controls, wheel, seek, step: Math.min(width / 5, minute) };
}
