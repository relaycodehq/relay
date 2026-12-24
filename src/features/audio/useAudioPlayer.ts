import { useEffect, useRef, useState } from "react";

// Only one audio tile plays at a time across the window.
let activePlayer: HTMLAudioElement | null = null;

function createPlayer(handlers: {
  onDuration: (seconds: number) => void;
  onTime: (seconds: number) => void;
  onPlaying: (playing: boolean) => void;
  onEnded: () => void;
  onError: () => void;
}) {
  const player = new Audio();
  player.preload = "metadata";
  player.addEventListener("loadedmetadata", () => {
    if (Number.isFinite(player.duration) && player.duration > 0)
      handlers.onDuration(player.duration);
  });
  player.addEventListener("timeupdate", () =>
    handlers.onTime(player.currentTime),
  );
  player.addEventListener("play", () => handlers.onPlaying(true));
  player.addEventListener("pause", () => handlers.onPlaying(false));
  player.addEventListener("ended", () => {
    if (activePlayer === player) activePlayer = null;
    handlers.onEnded();
  });
  player.addEventListener("error", handlers.onError);
  return player;
}

function disposePlayer(player: HTMLAudioElement | null) {
  if (!player) return;
  player.pause();
  if (activePlayer === player) activePlayer = null;
  player.src = "";
}

function ensurePlayer(
  audioRef: { current: HTMLAudioElement | null },
  url: string,
  handlers: Parameters<typeof createPlayer>[0],
) {
  audioRef.current ??= createPlayer(handlers);
  if (audioRef.current.src !== url) audioRef.current.src = url;
  return audioRef.current;
}

/** Lazily resolves an audio URL while ignoring stale completions after unmount or src change. */
function useAudioSource(src: string | undefined, load: (() => Promise<string>) | undefined) {
  const mountedRef = useRef(true);
  const requestRef = useRef(0);
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(src);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  const isActive = (token: number) => mountedRef.current && requestRef.current === token;
  useEffect(() => {
    requestRef.current++;
    setResolvedSrc(src);
  }, [src]);

  async function ensureUrl(token: number) {
    if (resolvedSrc || !load) return resolvedSrc;
    setLoading(true);
    setFailed(false);
    try {
      const url = await load();
      if (!isActive(token)) return undefined;
      setResolvedSrc(url);
      return url;
    } catch {
      if (isActive(token)) setFailed(true);
      return undefined;
    } finally {
      if (isActive(token)) setLoading(false);
    }
  }

  return { mountedRef, requestRef, isActive, loading, failed, setFailed, ensureUrl };
}

/** Manages an `<audio>` element with lazy URL loading, seeking, and single-active playback. */
export function useAudioPlayer({
  src,
  load,
  durationSec,
}: {
  src?: string;
  load?: () => Promise<string>;
  durationSec?: number;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const { mountedRef, requestRef, isActive, loading, failed, setFailed, ensureUrl } =
    useAudioSource(src, load);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number | undefined>(durationSec);

  useEffect(() => {
    if (durationSec !== undefined) setDuration(durationSec);
  }, [durationSec]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current++;
      disposePlayer(audioRef.current);
    };
  }, [mountedRef, requestRef]);

  const attach = (url: string) =>
    ensurePlayer(audioRef, url, {
      onDuration: setDuration,
      onTime: setCurrentTime,
      onPlaying: setPlaying,
      onEnded: () => (setPlaying(false), setCurrentTime(0)),
      onError: () => (setPlaying(false), setFailed(true)),
    });

  async function togglePlay() {
    if (loading) return;
    if (playing && audioRef.current) return audioRef.current.pause();
    const token = ++requestRef.current;
    const url = await ensureUrl(token);
    if (!url || !isActive(token)) return;
    setFailed(false);
    await playExclusive(attach(url)).catch((error: unknown) => {
      // Pausing before playback starts interrupts the pending play promise.
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (!isActive(token)) return;
      setPlaying(false);
      setFailed(true);
    });
  }

  async function seekTo(fraction: number) {
    const token = ++requestRef.current;
    const url = await ensureUrl(token);
    if (!url || !isActive(token)) return;
    const player = attach(url);
    const seek = () => {
      if (!isActive(token)) return;
      const next = seekPlayer(player, fraction, duration);
      if (next !== undefined) setCurrentTime(next);
    };
    // A clip in an answer has no known duration until the first load.
    if (!duration && !Number.isFinite(player.duration))
      player.addEventListener("loadedmetadata", seek, { once: true });
    else seek();
  }

  return { loading, playing, failed, currentTime, duration, togglePlay, seekTo };
}

function playExclusive(player: HTMLAudioElement) {
  if (activePlayer && activePlayer !== player) activePlayer.pause();
  activePlayer = player;
  return player.play();
}

function seekPlayer(
  player: HTMLAudioElement,
  fraction: number,
  fallbackDuration?: number,
) {
  const total =
    Number.isFinite(player.duration) && player.duration > 0
      ? player.duration
      : fallbackDuration;
  if (!total || total <= 0) return undefined;
  const next = Math.max(0, Math.min(1, fraction)) * total;
  player.currentTime = next;
  return next;
}
