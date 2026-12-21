/** `value`, or a cancellation as soon as `signal` aborts, leaving `value` running. */
export function untilAborted<T>(value: Promise<T>, signal?: AbortSignal) {
  if (!signal) return value;
  const cancelled = () =>
    new Error("Request cancelled or timed out. Please retry.");
  if (signal.aborted) return Promise.reject(cancelled());
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(cancelled());
    signal.addEventListener("abort", abort, { once: true });
    value
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * Short-lived shared cache for a PR's line comments and threads. Callers share
 * one in-flight fetch without passing their own `AbortSignal` into it, and a
 * rejected fetch only evicts its own cache entry.
 */
export class LineDiscussionCache<T> {
  private entries = new Map<string, { at: number; value: Promise<T> }>();

  get(key: string, load: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const known = this.entries.get(key);
    if (known && Date.now() - known.at < 15_000)
      return untilAborted(known.value, signal);
    const value = load();
    this.entries.set(key, { at: Date.now(), value });
    value.catch(() => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key);
    });
    if (this.entries.size > 20)
      this.entries.delete(this.entries.keys().next().value!);
    return untilAborted(value, signal);
  }

  delete(key: string) {
    this.entries.delete(key);
  }
}
