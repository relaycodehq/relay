export interface SwarmWorker {
  name: string;
  state: "running" | "sleeping" | "done" | "stopped" | "failed";
  /** Recorded activity in milliseconds since the epoch. */
  spans: [number, number][];
}

export interface SwarmSnapshot {
  workers: SwarmWorker[];
}
