import {
  relayEnv,
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from "../fixtures/electron";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  realpath,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { ProjectChat } from "../../shared/projects";
import { fakeCli, pathWith } from "../fixtures/fake-cli";
import { screenshot } from "../fixtures/screenshot";

async function seedSwarm(root: string) {
  const brain = join(root, "antigravity-acp", "brain");
  const session = randomUUID();
  const dir = join(brain, session, ".system_generated", "swarm");
  await mkdir(dir, { recursive: true });
  const members: Record<string, unknown> = {};
  const start = Date.now() - 25 * 60000;
  for (const [index, name] of [
    "first-pass",
    "agents",
    "threads",
    "diff",
    "worktrees",
    "renderer",
  ].entries()) {
    const id = randomUUID();
    members[name] = { conversation_id: id, phase: "RUNNING" };
    const logs = join(brain, id, ".system_generated", "logs");
    await mkdir(logs, { recursive: true });
    const events = Array.from({ length: 5 }, (_, i) =>
      JSON.stringify({
        created_at: new Date(
          start + ((index ? 20 : 0) + i) * 60000 + index * 4000,
        ).toISOString(),
        status: "DONE",
        tool_calls: [{ name: "read_file", args: { Path: "src/app.ts" } }],
      }),
    );
    await writeFile(join(logs, "transcript.jsonl"), events.join("\n"));
  }
  await writeFile(join(dir, "members.json"), JSON.stringify({ members }));
  await writeFile(
    join(dir, "board.jsonl"),
    JSON.stringify({
      seq: 1,
      agent: "first-pass",
      time: "2026-12-21 13:30:00",
      text: "@coordinator [done] Checked the renderer.",
    }),
  );
  return session;
}

test("shows the swarm once and scrubs without moving the thread", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "relay-swarm-")));
  const repo = join(root, "project"),
    data = join(root, "data"),
    bin = join(root, "bin");
  let app: ElectronApplication | undefined;
  try {
    await mkdir(repo);
    await mkdir(bin);
    const agent = await readFile(
      resolve("tests/fixtures/room-agent.cjs"),
      "utf8",
    );
    for (const name of ["codex", "claude"])
      await fakeCli(join(bin, name), agent);
    await mkdir(join(data, "project-chats"), { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", repo]);
    const projectId = randomUUID();

    const session = await seedSwarm(root);
    const chat: ProjectChat = {
      id: randomUUID(),
      projectId,
      title: "Bug hunt",
      created: 1,
      updated: 2,
      scope: { kind: "project" },
      sessions: { antigravity: { thread: session } },
      messages: [1, 2].map((n) => ({
        id: randomUUID(),
        role: "assistant",
        body: "Checking the desktop app.",
        provider: "antigravity",
        created: n,
        version: 1,
        status: "complete",
        trace: [
          {
            kind: "activity",
            id: "a",
            activity: {
              id: "a",
              label: "Run swarm",
              kind: "tool",
              status: "complete",
            },
          },
        ],
      })),
    };
    await writeFile(
      join(data, "project-chats", chat.id + ".json"),
      JSON.stringify(chat),
    );
    await writeFile(
      join(data, "state.json"),
      JSON.stringify({
        version: 1,
        folders: {},
        progress: {},
        projects: [
          {
            id: projectId,
            path: repo,
            name: "project",
            repository: null,
            added: 1,
          },
        ],
        chats: [{ ...chat, messages: undefined }],
      }),
    );
    const env = relayEnv();
    app = await electron.launch({
      env: {
        ...env,
        ...pathWith(env, bin),
        RELAY_TEST_DATA: data,
        GEMINI_HOME: root,
      },
    });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.locator(".sb-thread", { hasText: "Bug hunt" }).click();

    const card = page.locator(".swarm");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".swarm-row")).toHaveCount(5);
    const before = await card.boundingBox();
    await card.getByRole("slider").press("Home");
    await expect(card.locator(".swarm-row")).toHaveText("first-pass");
    await card.getByRole("slider").press("End");
    await expect(card.locator(".swarm-row")).toHaveCount(5);
    await expect
      .poll(async () => (await card.boundingBox())?.height)
      .toBe(before?.height);
    const slider = card.getByRole("slider");
    const box = (await slider.boundingBox())!;
    await page.mouse.move(box.x + box.width - 5, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x, box.y + 10, { steps: 10 });
    await page.mouse.up();
    await expect(card.locator(".swarm-row")).toHaveText("first-pass");
    await card.getByTitle("Jump to latest activity").click();
    await expect(card.locator(".swarm-row")).toHaveCount(5);
    await card.evaluate(async (el) => {
      await Promise.all(
        el.getAnimations({ subtree: true }).map((a) => a.finished),
      );
    });
    await screenshot(card, { path: join(tmpdir(), "relay-swarm.png") });
    await expect(card.locator(".swarm-board")).toContainText(
      "Checked the renderer",
    );
    await card.locator(".swarm-row").first().click();
    await expect(card.locator(".swarm-step").first()).toContainText(
      "Read app.ts",
    );
    await screenshot(card, {
      path: join(tmpdir(), "relay-swarm-activity.png"),
    });
    await card.getByLabel("Back to messages").click();
    await card.locator(".swarm-post button").click();
    await expect(card.locator(".swarm-report")).toContainText(
      "Checked the renderer",
    );
    await card.getByLabel("Back to messages").click();
    const track = (await card.locator(".swarm-track").first().boundingBox())!;
    await page.mouse.move(track.x + 10, track.y + 12);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width - 10, track.y + 12, {
      steps: 10,
    });
    await page.mouse.up();
    await expect(card.getByLabel("Back to messages")).toHaveCount(0);
    await expect(card.getByTitle("Jump to latest activity")).toBeEnabled();
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true });
  }
});
