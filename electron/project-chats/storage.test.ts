import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Store } from "../app/store";
import { ChatStorage } from "./storage";
import { AnswerRecorder } from "./answer-recorder";
import { chatSummary, queueMark } from "./chat-summaries";
import type { ChatMessage, ProjectChat } from "../../shared/projects";

let root: string, store: Store, storage: ChatStorage, changed: string[];

const open = async () => {
  store = new Store(join(root, "state"));
  await store.load();
  storage = new ChatStorage(store, join(root, "chats"), () => false);
  changed = [];
  storage.onSummaries((projectId) => changed.push(projectId));
};

const answer = (body: string): ChatMessage => ({
  id: crypto.randomUUID(),
  role: "assistant",
  body,
  status: "streaming",
  created: 1,
  provider: "codex",
  version: 1,
});

const thread = (): ProjectChat => ({
  id: crypto.randomUUID(),
  projectId: "p",
  scope: { kind: "project" },
  title: "Thread",
  created: 1,
  updated: 1,
  messages: [],
});

const listed = (chat: ProjectChat) =>
  store.get().chats!.find((c) => c.id === chat.id)!;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "relay-chat-storage-"));
  await open();
});

afterEach(() => rm(root, { recursive: true, force: true }));

it("lists each answering agent once, most recently used first, including side conversations", () => {
  const chat = thread();
  chat.messages = [
    { ...answer("First"), provider: "claude" },
    { ...answer("Second"), provider: "cursor" },
    { ...answer("Third"), provider: "opencode" },
    { ...answer("Fourth"), provider: "claude", parentId: "side" },
    answer("Working"),
    { ...answer("User message"), role: "user", provider: "cursor" },
  ];
  expect(chatSummary(chat).providers).toEqual([
    "codex",
    "claude",
    "opencode",
    "cursor",
  ]);
  chat.messages = [];
  expect(chatSummary(chat).providers).toEqual([]);
});

it("shows a thread as its starting agent until an answer says otherwise", () => {
  const chat: ProjectChat = { ...thread(), startingAgent: "codex" };
  expect(chatSummary(chat).provider).toBe("codex");
  expect(chatSummary(chat)).not.toHaveProperty("startingAgent");
  chat.messages = [{ ...answer("Done"), provider: "claude" }];
  expect(chatSummary(chat).provider).toBe("claude");
});

it("backfills agent history for older summaries even when the thread file is old", async () => {
  const chat = thread();
  chat.messages = [
    { ...answer("Earlier"), provider: "claude" },
    answer("Latest"),
  ];
  await storage.add(chat);
  await store.update((s) => {
    delete s.chats![0]!.providers;
  });
  await store.flush();
  await open();
  const old = new Date(Date.now() - 3_600_000);
  await utimes(join(root, "chats", chat.id + ".json"), old, old);
  await storage.reconcile(store.savedAtLoad);
  expect(listed(chat).providers).toEqual(["codex", "claude"]);
  expect(changed).toEqual(["p"]);
  changed.length = 0;
  await storage.reconcile(store.savedAtLoad);
  expect(changed).toEqual([]);
});

it("writes the summary when a save changes what the sidebar lists, and only then", async () => {
  const chat = thread();
  await storage.add(chat);
  chat.messages.push(answer("Hel"));
  await storage.save(chat);
  expect(listed(chat)).toMatchObject({ provider: "codex", empty: false });

  const write = vi.spyOn(store, "updateSoon");
  changed.length = 0;
  for (const body of ["Hello", "Hello wor", "Hello world"]) {
    chat.messages[0]!.body = body;
    await storage.save(chat);
  }
  expect(write).not.toHaveBeenCalled();
  expect(changed).toEqual([]);

  chat.title = "Greeting";
  await storage.save(chat);
  expect(listed(chat).title).toBe("Greeting");
  expect(write).toHaveBeenCalledTimes(1);
  expect(changed).toEqual(["p"]);
});

it("tells listeners when only the queue moves, so phones fetch it", async () => {
  const chat = thread();
  chat.messages.push(answer("Working on it"));
  await storage.add(chat);
  expect(listed(chat).queueMark).toBeUndefined();
  const input = (id: string) => ({ ...answer(id), id, body: id }) as never;
  const marks: (string | undefined)[] = [];
  for (const queue of [["a"], ["a", "b"], ["b", "a"], ["b"]]) {
    changed.length = 0;
    chat.queue = queue.map((id) => ({ input: input(id), created: 1 }));
    await storage.save(chat);
    expect(changed).toEqual(["p"]);
    marks.push(listed(chat).queueMark);
  }
  expect(new Set(marks).size).toBe(4);

  chat.queue = [];
  await storage.save(chat);
  expect(listed(chat).queueMark).toBeUndefined();
});

it("changes the queue mark for pause, errors and schedules, but stays quiet during streaming", async () => {
  const chat = thread();
  chat.messages.push(answer("Working"));
  const input = {
    id: "queued",
    body: "Next",
    images: [{ dataUrl: "large screenshot" }],
  } as never;
  chat.queue = [{ input, created: 1 }];
  await storage.add(chat);
  const initial = queueMark(chat);
  changed.length = 0;
  const update = vi.spyOn(store, "updateSoon");
  chat.messages[0].body += " token";
  chat.messages[0].version++;
  await storage.save(chat);
  expect(queueMark(chat)).toBe(initial);
  expect(changed).toEqual([]);
  expect(update).not.toHaveBeenCalled();

  const marks = [initial];
  chat.queuePaused = true;
  marks.push(queueMark(chat));
  chat.queue[0].error = "Couldn't send";
  marks.push(queueMark(chat));
  chat.scheduled = [{ input, at: 123, created: 1 }];
  marks.push(queueMark(chat));
  chat.scheduled[0].at++;
  marks.push(queueMark(chat));
  chat.scheduled[0].error = "Failed";
  marks.push(queueMark(chat));
  expect(new Set(marks).size).toBe(marks.length);
  delete chat.queue;
  const noQueue = queueMark(chat);
  chat.queue = [];
  expect(queueMark(chat)).toBe(noQueue);
});

it("holds the summary back until it is synced", async () => {
  const chat = thread();
  await storage.add(chat);
  chat.updated = 99;
  await storage.save(chat, { holdSummary: true });
  expect(listed(chat).updated).toBe(1);
  await storage.syncSummary(chat);
  expect(listed(chat).updated).toBe(99);
});

it("tells who listens for saves of each write, the turn end's held summary too", async () => {
  const chat = thread();
  const saved: ProjectChat[] = [];
  const off = storage.onSaved((c) => saved.push(c));
  await storage.add(chat);
  await storage.save(chat, { holdSummary: true });
  expect(saved).toEqual([chat, chat]);
  expect(saved[0]).toBe(chat);
  off();
  await storage.save(chat);
  expect(saved).toHaveLength(2);
});

it("leaves a thread that isn't listed to add", async () => {
  const chat = thread();
  storage.keep(chat);
  await storage.save(chat);
  expect(store.get().chats ?? []).toEqual([]);
  await storage.addSummary(chat);
  expect(store.get().chats).toHaveLength(1);
});

it("removes a thread with its pages, and a late save from what still ran in it doesn't write it back", async () => {
  const chat = thread();
  await storage.add(chat);
  await storage.renders.save(chat.id, crypto.randomUUID(), ["<p>Page</p>"]);

  await storage.remove(chat);
  chat.title = "Named too late";
  await storage.save(chat);

  expect(existsSync(join(root, "chats", `${chat.id}.json`))).toBe(false);
  expect(existsSync(join(root, "chats", "renders", chat.id))).toBe(false);
  expect(store.get().chats).toEqual([]);
});

it("flush reports a failed cached write and retries it after storage is repaired", async () => {
  const chat = thread();
  await storage.add(chat);
  const path = join(root, "chats", chat.id + ".json");
  await rename(path, path + ".backup");
  await mkdir(path);
  chat.title = "Keep this unsaved title";
  await expect(storage.save(chat)).rejects.toThrow();
  expect(storage.busy().writes).toEqual([]);
  // An empty queue does not mean the cached data was saved successfully.
  await expect(storage.flush()).rejects.toThrow();
  await rm(path, { recursive: true });
  await rename(path + ".backup", path);
  await storage.flush();
  expect(JSON.parse(await readFile(path, "utf8")).title).toBe(chat.title);
  expect(listed(chat).title).toBe(chat.title);
});

const others = async (count: number) => {
  for (let i = 0; i < count; i++) {
    const other = thread();
    await storage.add(other);
    await storage.load(other.id);
  }
};

it("keeps a thread let go of as the one copy while something still holds it", async () => {
  const held = thread();
  await storage.add(held);
  await others(20);
  held.title = "Not saved yet";
  // A second copy read from disk would lose the title on its next save.
  expect(await storage.load(held.id)).toBe(held);
});

it("reads a thread back from disk once nothing holds it, with what was saved", async () => {
  const id = await (async () => {
    const chat = thread();
    await storage.add(chat);
    chat.title = "Saved title";
    await storage.save(chat);
    return chat.id;
  })();
  await others(20);
  // WeakRefs keep their target until the current job ends.
  await new Promise((r) => setImmediate(r));
  setFlagsFromString("--expose-gc");
  (runInNewContext("gc") as () => void)();
  expect(storage.cached(id)).toBeUndefined();
  expect((await storage.load(id)).title).toBe("Saved title");
});

it("reads back a review it let go of mid-session as it left it, and stops it only after a restart", async () => {
  const id = await (async () => {
    const chat: ProjectChat = {
      ...thread(),
      // Saved before a thread held rounds: it migrates on reading.
      deepReview: {
        scope: {
          label: "PR #4",
          target: {
            kind: "pr",
            ref: { owner: "relay", name: "relay", number: 4 },
          },
        },
        status: "reviewing",
        reviewers: [],
        lead: { provider: "codex" },
      } as unknown,
      queue: [{ input: { id: "q", runtimeMode: "full-access" }, created: 1 }],
    } as unknown as ProjectChat;
    await storage.add(chat);
    return chat.id;
  })();
  await others(20);
  await new Promise((r) => setImmediate(r));
  setFlagsFromString("--expose-gc");
  (runInNewContext("gc") as () => void)();
  expect(storage.cached(id)).toBeUndefined();
  const again = await storage.load(id);
  expect(again.reviews?.at(-1)?.status).toBe("reviewing");
  expect(again.queuePaused).toBeUndefined();
  await open();
  const restarted = await storage.load(id);
  expect(restarted.reviews?.at(-1)?.status).toBe("stopped");
  expect(restarted.queuePaused).toBe(true);
});

it("puts right a summary a crash left behind its thread", async () => {
  const chat = thread();
  await storage.add(chat);
  const stale = thread();
  await storage.add(stale);
  // Their files moved on, and the process died before the store heard.
  chat.title = "Renamed before the crash";
  chat.messages.push(answer("Done"));
  stale.title = "Also renamed";
  await storage.save(chat, { holdSummary: true });
  await storage.save(stale, { holdSummary: true });
  await store.flush();
  expect(listed(chat).title).toBe("Thread");

  await open();
  const old = new Date(Date.now() - 3_600_000);
  // Written long before the store was, so the store can't have missed it.
  await utimes(join(root, "chats", stale.id + ".json"), old, old);
  await storage.reconcile(store.savedAtLoad);

  expect(listed(chat)).toMatchObject({
    title: "Renamed before the crash",
    provider: "codex",
    empty: false,
  });
  expect(listed(stale).title).toBe("Thread");
  expect(changed).toEqual(["p"]);
});

it("removes the hidden threads Ultraplan's thinkers left behind, and keeps the thread they served", async () => {
  const parent = thread();
  const thinker = {
    ...thread(),
    thinker: { parent: parent.id, request: "r", slot: 0 },
  } as ProjectChat;
  await storage.add(parent);
  await storage.add(thinker);
  await storage.reconcile(store.savedAtLoad);

  expect(store.get().chats!.map((c) => c.id)).toEqual([parent.id]);
  await expect(
    readFile(join(root, "chats", thinker.id + ".json"), "utf8"),
  ).rejects.toThrow();
  await expect(storage.load(parent.id)).resolves.toMatchObject({
    id: parent.id,
  });
});

it("drops the fractions older imports left in a thread's times, in the list and the thread", async () => {
  const at = 1_700_000_000_000;
  const mtime = at + 0.75;
  const old = {
    ...thread(),
    updated: mtime,
    seenAt: mtime,
    settledAt: mtime,
  };
  await storage.add(old);
  await store.flush();
  // Long before the store was saved, so launch doesn't read the thread's file.
  await utimes(join(root, "chats", old.id + ".json"), 1, 1);

  await open();
  expect(listed(old).updated).toBe(mtime);
  await storage.reconcile(store.savedAtLoad);

  const whole = { updated: at, seenAt: at, settledAt: at };
  expect(listed(old)).toMatchObject(whole);
  expect(await storage.load(old.id)).toMatchObject(whole);
});

it("derives open questions from messages, clearing the flag after answers or dismissals", () => {
  const chat = thread();
  const group = { id: "ask", questions: [{ id: "q", question: "Which?" }] };
  chat.messages = [
    { ...answer("Question"), questions: [group], parentId: "side" },
  ];
  expect(chatSummary(chat).asking).toBe(true);
  chat.asking = true; // A loaded or forked summary is never the source of truth.
  chat.messages[0].questions![0].dismissed = true;
  expect(chatSummary(chat).asking).toBeUndefined();
  delete chat.messages[0].questions![0].dismissed;
  chat.messages[0].questions![0].answers = { q: ["This"] };
  expect(chatSummary(chat).asking).toBeUndefined();
});

const chatsFile = (chat: ProjectChat, live = false) =>
  join(root, "chats", chat.id + (live ? ".live.json" : ".json"));
const exists = (path: string) =>
  readFile(path).then(
    () => true,
    () => false,
  );

it("checkpoints a streaming answer beside the thread, and a restart reads it back over the thread", async () => {
  const chat = thread();
  const earlier = {
    ...answer("x".repeat(50_000)),
    status: "complete" as const,
  };
  const streaming = answer("Start");
  chat.messages = [earlier, streaming];
  await storage.add(chat);
  const full = await readFile(chatsFile(chat), "utf8");

  streaming.body = "Start, then more";
  streaming.version++;
  chat.updated = 2;
  await storage.checkpoint(chat);

  expect(await readFile(chatsFile(chat), "utf8")).toBe(full);
  const live = JSON.parse(await readFile(chatsFile(chat, true), "utf8"));
  expect(live.messages.map((m: ChatMessage) => m.id)).toEqual([streaming.id]);
  expect(live.chat.updated).toBe(2);

  await store.flush();
  await open();
  const back = await storage.load(chat.id);
  expect(back.messages.map((m) => m.body)).toEqual([
    earlier.body,
    "Start, then more",
  ]);
  expect(back.updated).toBe(2);
  expect("rev" in back).toBe(false);
});

it("publishes a streaming answer's held-back edits before another caller's checkpoint, so it doesn't leave them out", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const chat = thread();
  const earlier = {
    ...answer("x".repeat(50_000)),
    status: "complete" as const,
  };
  const streaming = answer("Start");
  chat.messages = [earlier, streaming];
  await storage.add(chat);
  const recorder = new AnswerRecorder(
    chat,
    streaming,
    () => {},
    () => storage.checkpoint(chat),
  );

  recorder.text("Start, then more");
  // A seen mark, or the next send, checkpoints before the 40ms publish.
  await storage.checkpoint(chat);

  await open();
  const back = await storage.load(chat.id);
  expect(back.messages.at(-1)!.body).toBe("Start, then more");
  recorder.end();
  vi.useRealTimers();
});

it("keeps a steer's move of the answer: the new answer below it, the read steer, and the one above dropped", async () => {
  const chat = thread();
  const prompt = { ...answer("Do it"), role: "user" as const };
  const above = answer("");
  const steer = { ...answer("Actually, this"), role: "user" as const };
  steer.unread = true;
  chat.messages = [prompt, above, steer];
  await storage.add(chat);

  delete steer.unread;
  steer.version++;
  chat.messages.splice(chat.messages.indexOf(above), 1);
  const below = answer("On it");
  chat.messages.push(below);
  await storage.checkpoint(chat);

  await open();
  const back = await storage.load(chat.id);
  expect(back.messages.map((m) => m.id)).toEqual([
    prompt.id,
    steer.id,
    below.id,
  ]);
  expect(back.messages[1]!.unread).toBeUndefined();
});

it("drops the checkpoint once the thread is saved whole, and ignores one written over an older save", async () => {
  const chat = thread();
  const streaming = answer("Start");
  const earlier = {
    ...answer("x".repeat(50_000)),
    status: "complete" as const,
  };
  chat.messages = [earlier, streaming];
  await storage.add(chat);
  streaming.body = "Checkpointed";
  streaming.version++;
  await storage.checkpoint(chat);
  const stale = await readFile(chatsFile(chat, true), "utf8");

  streaming.body = "Finished";
  streaming.status = "complete";
  streaming.version++;
  await storage.save(chat);
  expect(await exists(chatsFile(chat, true))).toBe(false);

  // A crash between the full write and removing the checkpoint leaves it behind.
  await writeFile(chatsFile(chat, true), stale);
  await open();
  expect((await storage.load(chat.id)).messages[1]!.body).toBe("Finished");
});

it("saves the thread whole when there's no saved file to build on, or the turn changed most of it", async () => {
  const chat = thread();
  const streaming = answer("Start");
  chat.messages = [streaming];
  await storage.add(chat);
  // A file from before checkpoints has no mark to build on.
  const file = JSON.parse(await readFile(chatsFile(chat), "utf8"));
  delete file.rev;
  await writeFile(chatsFile(chat), JSON.stringify(file));
  await open();
  const loaded = await storage.load(chat.id);
  loaded.messages[0]!.body = "Whole";
  loaded.messages[0]!.version++;
  await storage.checkpoint(loaded);
  expect(await exists(chatsFile(chat, true))).toBe(false);
  expect(await readFile(chatsFile(chat), "utf8")).toContain("Whole");

  // The answer is most of this thread: a checkpoint would be as big as the file.
  loaded.messages[0]!.body = "y".repeat(10_000);
  loaded.messages[0]!.version++;
  await storage.checkpoint(loaded);
  expect(await exists(chatsFile(chat, true))).toBe(false);
  expect(await readFile(chatsFile(chat), "utf8")).toContain("y".repeat(10_000));
});
