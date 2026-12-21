import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm, appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readSwarm } from "./swarm";

it("scopes workers to the session and follows appended events and reassignment", async () => {
  const home = await mkdtemp(join(tmpdir(), "swarm-"));
  try {
    const session = randomUUID();
    const id = randomUUID();
    const brain = join(home, "antigravity-acp", "brain");
    const dir = join(brain, session, ".system_generated", "swarm");
    const logs = join(brain, id, ".system_generated", "logs");
    await mkdir(dir, { recursive: true });
    await mkdir(logs, { recursive: true });
    expect(await readSwarm(home, session)).toBeNull();
    await writeFile(
      join(dir, "members.json"),
      JSON.stringify({
        members: {
          coordinator: { conversation_id: session, phase: "RUNNING" },
          invalid: { conversation_id: "../other", phase: "RUNNING" },
          editor: { conversation_id: id, phase: "RUNNING" },
        },
      }),
    );
    const board = join(dir, "board.jsonl");
    await writeFile(
      board,
      JSON.stringify({
        agent: "editor",
        seq: 1,
        time: "2026-12-21 13:15:00",
        text: "@coordinator [done] Report",
      }) + "\n",
    );
    const log = join(logs, "transcript.jsonl");
    const row = (t: number) =>
      JSON.stringify({
        created_at: new Date(t).toISOString(),
        content: "not for display",
        tool_calls: [
          { name: "read_file", args: { Path: '"/project/src/index.ts"' } },
          { name: "run_command", args: { CommandLine: "private command" } },
        ],
      });
    await writeFile(
      log,
      [row(1000), row(3000), row(90000).slice(0, 12)].join("\n"),
    );
    expect((await readSwarm(home, session))?.workers).toMatchObject([
      { name: "editor", state: "done", spans: [[1000, 3000]] },
    ]);
    const snapshot = await readSwarm(home, session);
    expect(snapshot?.posts).toEqual([
      { seq: 1, time: "13:15", agent: "editor", text: "Report" },
    ]);
    expect(snapshot?.workers[0].steps.slice(-2)).toEqual([
      { label: "Read index.ts", time: 3000 },
      { label: "run command", time: 3000 },
    ]);
    expect(JSON.stringify(snapshot)).not.toMatch(
      /private command|not for display|project\/src/,
    );
    await appendFile(
      board,
      JSON.stringify({ agent: "coordinator", text: "@editor verify again" }),
    );
    await appendFile(log, row(90000).slice(12));
    expect((await readSwarm(home, session))?.workers).toMatchObject([
      {
        name: "editor",
        state: "running",
        spans: [
          [1000, 3000],
          [90000, 90000],
        ],
      },
    ]);
    expect(await readSwarm(home, "../" + session)).toBeNull();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
