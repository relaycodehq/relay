import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  applyDraftWrite,
  type DraftChange,
  type DraftDevice,
  type DraftWrite,
  type SharedDraft,
} from "../../../shared/drafts";
import type { DraftImage, DraftImageMetadata } from "../images/draft-images";

// The main process, as far as this window sees it: the real merge rules over a map.
const main = new Map<string, SharedDraft>();
let rev = 0;
const writes: DraftWrite[] = [];
let hear: ((change: DraftChange) => void) | undefined;
let readShared = async () => [...main.values()];
let writeShared:
  | ((list: DraftWrite[]) => Promise<(SharedDraft | null)[]>)
  | undefined;
let resolveSharedOther:
  | ((key: string, drop: boolean) => Promise<SharedDraft | null>)
  | undefined;

function take(write: DraftWrite, by: DraftDevice) {
  const { draft, changed } = applyDraftWrite(
    main.get(write.key),
    write,
    by,
    () => ++rev,
  );
  if (draft) main.set(write.key, draft);
  else main.delete(write.key);
  return { draft, changed };
}

/** A phone writes, and the main process tells this window. */
function phone(write: Omit<DraftWrite, "base" | "at"> & { at?: number }) {
  const { draft, changed } = take(
    { base: main.get(write.key)?.rev ?? 0, at: Date.now(), ...write },
    "phone:p1",
  );
  if (changed)
    hear?.({
      key: write.key,
      draft,
      ...(write.sent !== undefined && !draft ? { sent: true as const } : {}),
    });
}

const images = new Map<string, DraftImage[]>();
const saved = new Set<(key: string, list: DraftImage[]) => void>();
const metadataListeners = new Set<
  (key: string, value: DraftImageMetadata | undefined) => void
>();

const metadataOf = (list: DraftImage[]): DraftImageMetadata => ({
  numbers: list.map((i) => i.n),
  loose: list.filter((i) => i.n === undefined).length,
});

const loadImages = vi.fn(async (key: string) => images.get(key) ?? []);

const readMetadata = vi.fn(
  async () =>
    new Map([...images].map(([key, list]) => [key, metadataOf(list)])),
);

vi.mock("../images/draft-images", () => ({
  loadDraftImages: (key: string) => loadImages(key),
  saveDraftImages: async (key: string, list: DraftImage[]) => {
    images.set(key, list);
    metadataListeners.forEach((listener) =>
      listener(key, list.length ? metadataOf(list) : undefined),
    );
    saved.forEach((listener) => listener(key, list));
  },
  draftImageKeys: async () => [...images.keys()],
  readDraftImageMetadata: () => readMetadata(),
  onDraftImageMetadata: (
    listener: (key: string, value: DraftImageMetadata | undefined) => void,
  ) => {
    metadataListeners.add(listener);
    return () => metadataListeners.delete(listener);
  },
  onDraftImagesSaved: (listener: (key: string, list: DraftImage[]) => void) => {
    saved.add(listener);
    return () => saved.delete(listener);
  },
  onDraftImagesChanged: () => () => {},
  draftImageCount: () => 0,
  draftsWithImages: () => [],
  readDraftImageCounts: async () => {},
  onDraftImageCount: () => () => {},
}));

vi.mock("../../lib/api", () => ({
  api: {
    sharedDrafts: () => readShared(),
    writeSharedDrafts: async (list: DraftWrite[]) =>
      writeShared
        ? writeShared(list)
        : list.map((write) => {
            writes.push(write);
            return take(write, "desktop").draft;
          }),
    onSharedDraft: (listener: (change: DraftChange) => void) => {
      hear = listener;
      return () => {};
    },
    sharedDraftOther: async (key: string, drop: boolean) =>
      resolveSharedOther ? resolveSharedOther(key, drop) : null,
  },
}));

const store = new Map<string, string>();
const chat = "chat-1";
const key = `chat-draft:${chat}`;
let sync: typeof import("./draft-sync");
let drafts: typeof import("./drafts");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(1_000_000);
  store.clear();
  images.clear();
  saved.clear();
  metadataListeners.clear();
  loadImages.mockClear();
  readMetadata
    .mockReset()
    .mockImplementation(
      async () =>
        new Map([...images].map(([key, list]) => [key, metadataOf(list)])),
    );
  main.clear();
  writes.length = 0;
  rev = 0;
  hear = undefined;
  readShared = async () => [...main.values()];
  writeShared = undefined;
  resolveSharedOther = undefined;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  });
  vi.stubGlobal("window", { addEventListener() {} });
  vi.resetModules();
  sync = await import("./draft-sync");
  drafts = await import("./drafts");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function start() {
  sync.startDraftSync({ takes: true });
  await vi.advanceTimersByTimeAsync(0);
}

const pause = () => vi.advanceTimersByTimeAsync(400);

function delaySnapshot() {
  let finish!: (drafts: SharedDraft[]) => void;
  const pending = new Promise<SharedDraft[]>((resolve) => {
    finish = resolve;
  });
  readShared = () => pending;
  return async (list: SharedDraft[]) => {
    finish(list);
    await vi.advanceTimersByTimeAsync(0);
  };
}

it("shares what's typed once the typing pauses", async () => {
  await start();
  drafts.writeDraft(key, "Fix");
  drafts.writeDraft(key, "Fix the login");
  expect(writes).toEqual([]);
  await pause();
  expect(writes).toMatchObject([{ key: chat, text: "Fix the login", base: 0 }]);
  expect(main.get(chat)).toMatchObject({ origin: "desktop", rev: 1 });
});

it("keeps a draft synced while the initial snapshot was still arriving", async () => {
  const finish = delaySnapshot();
  await start();
  drafts.writeDraft(key, "Words dictated while the draft list loads");
  await pause();
  expect(main.get(chat)?.text).toBe(
    "Words dictated while the draft list loads",
  );
  await finish([]);
  expect(drafts.readDraft(key)).toBe(
    "Words dictated while the draft list loads",
  );
});

it("keeps a newer live edit instead of the initial snapshot's older text", async () => {
  take({ key: chat, text: "Old words", base: 0, at: 1 }, "phone:p1");
  const snapshot = [...main.values()];
  const finish = delaySnapshot();
  await start();
  phone({ key: chat, text: "The complete dictated message" });
  await finish(snapshot);
  expect(drafts.readDraft(key)).toBe("The complete dictated message");
  await pause();
  expect(writes).toEqual([]);
});

it("doesn't restore a draft sent while the initial snapshot was arriving", async () => {
  take({ key: chat, text: "Already sent", base: 0, at: 1 }, "phone:p1");
  const snapshot = [...main.values()];
  const finish = delaySnapshot();
  await start();
  phone({ key: chat, text: "", sent: "Already sent" });
  await finish(snapshot);
  expect(drafts.readDraft(key)).toBe("");
  await pause();
  expect(writes).toEqual([]);
});

it("puts a phone's edit in the composer and doesn't send it back", async () => {
  await start();
  phone({ key: chat, text: "From the couch" });
  expect(drafts.readDraft(key)).toBe("From the couch");
  await pause();
  expect(writes).toEqual([]);
});

it("keeps a phone's edit out of a composer being typed in; the later edit wins, the other a tap away", async () => {
  await start();
  drafts.writeDraft(key, "Typed here");
  vi.setSystemTime(999_000);
  phone({ key: chat, text: "Typed on the phone", at: 999_000 });
  expect(drafts.readDraft(key)).toBe("Typed here");
  vi.setSystemTime(1_001_000);
  await pause();
  expect(main.get(chat)).toMatchObject({
    text: "Typed here",
    other: { text: "Typed on the phone", by: "phone:p1" },
  });
  expect(drafts.readDraft(key)).toBe("Typed here");
});

it("empties a draft sent from the phone and marks it sent, for Activity", async () => {
  await start();
  phone({ key: chat, text: "Ship it" });
  phone({ key: chat, text: "", sent: "Ship it" });
  expect(drafts.readDraft(key)).toBe("");
  expect(drafts.draftSentAt(chat)).toBe(Date.now());
});

it("tells the computer a send from here went, not that it was cleared", async () => {
  await start();
  drafts.writeDraft(key, "Ship it");
  await pause();
  drafts.markDraftSent(chat);
  drafts.writeDraft(key, "");
  await pause();
  expect(writes.at(-1)).toMatchObject({ key: chat, text: "", sent: "Ship it" });
  expect(main.has(chat)).toBe(false);
});

it("lines up on start: pushes a draft from before sharing, takes a phone's", async () => {
  store.set(
    `relay-draft:${chat}`,
    JSON.stringify({ v: 1, main: { text: "Only here" } }),
  );
  take({ key: "chat-2", text: "From the phone", base: 0, at: 1 }, "phone:p1");
  await start();
  await pause();
  expect(main.get(chat)).toMatchObject({
    text: "Only here",
    origin: "desktop",
  });
  expect(drafts.readDraft("chat-draft:chat-2")).toBe("From the phone");
});

it("drops on start what was sent elsewhere while this window was closed", async () => {
  await start();
  drafts.writeDraft(key, "Ship it");
  await pause();
  main.delete(chat);
  vi.resetModules();
  sync = await import("./draft-sync");
  drafts = await import("./drafts");
  await start();
  expect(drafts.readDraft(key)).toBe("");
});

it("counts a screenshot as the desktop's part of a draft", async () => {
  await start();
  const { saveDraftImages } = await import("../images/draft-images");
  await saveDraftImages(key, [
    { id: "s1", name: "shot.png", mimeType: "image/png", dataUrl: "data:," },
  ]);
  await pause();
  expect(main.get(chat)).toMatchObject({
    text: "",
    extras: { screenshots: [0] },
  });
});

it("starts from screenshot metadata and follows other windows without loading payloads", async () => {
  images.set(key, [
    {
      id: "loose",
      name: "loose.png",
      mimeType: "image/png",
      dataUrl: "data:,",
    },
    {
      id: "undo",
      name: "undo.png",
      mimeType: "image/png",
      dataUrl: "data:,",
      n: 7,
    },
  ]);
  await start();
  await pause();
  expect(main.get(chat)?.extras?.screenshots).toEqual([0]);
  // Another window already pushed its save; this one only needs its numbers
  // to accompany a later text edit here.
  metadataListeners.forEach((listener) =>
    listener(key, { numbers: [2], loose: 0 }),
  );
  drafts.writeDraft(key, "Compare [Image #2]");
  await pause();
  expect(main.get(chat)?.extras?.screenshots).toEqual([2]);
  expect(loadImages).not.toHaveBeenCalled();
});

it("retries failed startup metadata once without treating screenshots as missing", async () => {
  images.set(key, [
    {
      id: "shot",
      name: "shot.png",
      mimeType: "image/png",
      dataUrl: "data:,",
      n: 7,
    },
  ]);
  drafts.writeDraft(key, "Keep [Image #7]");
  readMetadata.mockRejectedValueOnce(
    new Error("Storage temporarily unavailable"),
  );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await start();
    expect(writes).toEqual([]);
    expect(drafts.readDraft(key)).toBe("Keep [Image #7]");
    await vi.advanceTimersByTimeAsync(5000);
    expect(readMetadata).toHaveBeenCalledTimes(2);
    expect(main.get(chat)).toMatchObject({
      text: "Keep [Image #7]",
      extras: { screenshots: [7] },
    });
    expect(loadImages).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

it("bounds startup retries when screenshot storage remains unavailable", async () => {
  readMetadata.mockRejectedValue(new Error("Storage unavailable"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await start();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(readMetadata).toHaveBeenCalledTimes(2);
    expect(writes).toEqual([]);
  } finally {
    warn.mockRestore();
  }
});

it("counts a new thread's picked worktree start as the desktop's part", async () => {
  await start();
  const { threadStorage } = await import("../../lib/thread-storage");
  threadStorage("new:p1").start.save({ on: "feature" });
  drafts.writeDraft("chat-draft:new:p1", "Carry it on");
  await pause();
  expect(main.get("new:p1")).toMatchObject({ extras: { start: true } });
});

it("shares what's typed in another composer while a phone's held send clears its own", async () => {
  await start();
  let cleared!: () => void;
  const clearing = sync.quietly(
    chat,
    () => new Promise<void>((resolve) => (cleared = resolve)),
  );
  drafts.writeDraft("chat-draft:chat-2", "Typed meanwhile");
  cleared();
  await clearing;
  await pause();
  expect(main.get("chat-2")?.text).toBe("Typed meanwhile");
});

it("doesn't share what a phone's held send clears, though a phone's edit lands meanwhile", async () => {
  await start();
  drafts.writeDraft(key, "Look at [Image #1]");
  await pause();
  const sent = writes.length;
  let cleared!: () => void;
  const clearing = sync.quietly(chat, async () => {
    // A phone's edit to another thread comes in while this one's clearing.
    phone({ key: "chat-2", text: "From the phone" });
    await new Promise<void>((resolve) => (cleared = resolve));
    drafts.writeDraft(key, "");
  });
  cleared();
  await clearing;
  await pause();
  expect(writes.slice(sent)).toEqual([]);
});

it("keeps a thread quiet until both of two overlapping held sends have cleared", async () => {
  await start();
  drafts.writeDraft(key, "Look at [Image #1]");
  await pause();
  const sent = writes.length;
  let firstDone!: () => void;
  let secondDone!: () => void;
  const first = sync.quietly(
    chat,
    () => new Promise<void>((resolve) => (firstDone = resolve)),
  );
  const second = sync.quietly(chat, async () => {
    await new Promise<void>((resolve) => (secondDone = resolve));
    drafts.writeDraft(key, "");
  });
  firstDone();
  await first;
  secondDone();
  await second;
  await pause();
  expect(writes.slice(sent)).toEqual([]);
});

it("retries a failed writeSharedDrafts and accepts later phone updates once recovered", async () => {
  await start();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  let attempts = 0;
  writeShared = async (list) => {
    attempts++;
    if (attempts === 1) throw new Error("IPC failed");
    return list.map((write) => {
      writes.push(write);
      return take(write, "desktop").draft;
    });
  };
  try {
    drafts.writeDraft(key, "Retry me");
    await pause();
    expect(attempts).toBe(1);
    expect(main.get(chat)).toBeUndefined();

    await vi.advanceTimersByTimeAsync(5_400);
    expect(attempts).toBe(2);
    expect(main.get(chat)?.text).toBe("Retry me");

    phone({ key: chat, text: "Updated from phone" });
    expect(drafts.readDraft(key)).toBe("Updated from phone");
  } finally {
    warn.mockRestore();
  }
});

it("waits for an in-flight flush before resolveOther calls sharedDraftOther", async () => {
  await start();
  const order: string[] = [];
  let finishFlush!: (result: (SharedDraft | null)[]) => void;
  writeShared = () =>
    new Promise((resolve) => {
      order.push("write:start");
      finishFlush = (result) => {
        order.push("write:end");
        resolve(result);
      };
    });
  resolveSharedOther = async () => {
    order.push("other");
    return {
      key: chat,
      text: "Phone version",
      rev: 3,
      at: Date.now(),
      by: "phone:p1",
      origin: "phone:p1",
    };
  };

  drafts.writeDraft(key, "Desktop edit");
  await pause();
  expect(order).toEqual(["write:start"]);

  const resolving = sync.resolveOther(key, false);
  await vi.advanceTimersByTimeAsync(0);
  expect(order).toEqual(["write:start"]);

  finishFlush([
    {
      key: chat,
      text: "Desktop edit",
      rev: 2,
      at: Date.now(),
      by: "desktop",
      origin: "desktop",
    },
  ]);
  await resolving;
  expect(order).toEqual(["write:start", "write:end", "other"]);
  expect(drafts.readDraft(key)).toBe("Phone version");
});
