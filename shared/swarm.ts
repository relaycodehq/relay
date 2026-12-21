export interface SwarmActivity {
  time: number;
  label: string;
}

export interface SwarmPost {
  seq: number;
  agent: string;
  time: string;
  text: string;
}

export interface SwarmWorker {
  model?: string;
  workspace?: string;
  steps: SwarmActivity[];
  name: string;
  state: "running" | "sleeping" | "done" | "stopped" | "failed";
  /** Recorded activity in milliseconds since the epoch. */
  spans: [number, number][];
}

export interface SwarmSnapshot {
  posts: SwarmPost[];
  workers: SwarmWorker[];
}
