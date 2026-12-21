import { open, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { SwarmSnapshot, SwarmWorker } from "../../../shared/swarm";
import { appDataDir } from "./account";

const member = z.object({
  conversation_id: z.uuid(),
  phase: z.string(),
  killed: z.boolean().optional(),
});

const roster = z.object({ members: z.record(z.string(), z.unknown()) });
const post = z.object({ agent: z.string(), text: z.string() });
const event = z.object({ created_at: z.string() });

async function optionalFile(path: string) {
  try {
    return await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

// The engine appends JSONL while Relay is reading. Ignore incomplete records.
async function records(path: string, consume: (row: unknown) => void) {
  const file = await open(path, "r");
  try {
    for await (const line of file.readLines()) {
      if (!line) continue;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        continue;
      }
      consume(value);
    }
  } finally {
    await file.close();
  }
}

type Spans = SwarmWorker["spans"];
const cache = new Map<string, { mtime: number; size: number; spans: Spans }>();

async function activity(path: string): Promise<Spans> {
  const info = await optionalFile(path);
  if (!info?.isFile()) return [];
  const previous = cache.get(path);
  if (previous?.mtime === info.mtimeMs && previous.size === info.size)
    return previous.spans;
  const spans: Spans = [];
  await records(path, (row) => {
    const stamp = event.safeParse(row).data?.created_at;
    if (!stamp) return;
    const time = Date.parse(stamp);
    if (!Number.isFinite(time)) return;
    const last = spans.at(-1);
    // Quiet minutes separate bursts. A timestamp alone isn't a running timer.
    if (!last || time - last[1] > 60_000) spans.push([time, time]);
    else last[1] = Math.max(last[1], time);
  });
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  cache.set(path, { mtime: info.mtimeMs, size: info.size, spans });
  return spans;
}

async function reports(path: string) {
  const done = new Set<string>();
  if (!(await optionalFile(path))?.isFile()) return done;
  await records(path, (row) => {
    const message = post.safeParse(row).data;
    if (!message) return;
    if (message.agent === "coordinator") {
      for (const [, name] of message.text.matchAll(/@([\w-]+)/g))
        done.delete(name!);
    } else if (/^(?:@coordinator\s+)?\[done\]/i.test(message.text))
      done.add(message.agent);
    else done.delete(message.agent);
  });
  return done;
}

function status(
  m: z.infer<typeof member>,
  reported: boolean,
): SwarmWorker["state"] {
  if (m.phase === "FAILED" || m.phase === "ERROR") return "failed";
  if (reported || m.phase === "DONE") return "done";
  if (m.killed || m.phase === "KILLED") return "stopped";
  if (m.phase === "RUNNING") return "running";
  return "sleeping";
}

export async function readSwarm(
  home: string,
  session: string,
): Promise<SwarmSnapshot | null> {
  if (!z.uuid().safeParse(session).success) return null;
  const brain = join(home, appDataDir, "brain");
  const dir = join(brain, session, ".system_generated", "swarm");
  const path = join(dir, "members.json");
  if (!(await optionalFile(path))?.isFile()) return null;
  const { members } = roster.parse(JSON.parse(await readFile(path, "utf8")));
  const done = await reports(join(dir, "board.jsonl"));
  const workers: SwarmWorker[] = [];
  for (const [name, value] of Object.entries(members)) {
    const m = member.safeParse(value).data;
    if (!m || m.conversation_id === session || name === "coordinator") continue;
    const path = join(
      brain,
      m.conversation_id,
      ".system_generated",
      "logs",
      "transcript.jsonl",
    );
    const spans = await activity(path);
    workers.push({ name, state: status(m, done.has(name)), spans });
  }
  workers.sort(
    (a, b) => (a.spans[0]?.[0] ?? Infinity) - (b.spans[0]?.[0] ?? Infinity),
  );
  return workers.length ? { workers } : null;
}
