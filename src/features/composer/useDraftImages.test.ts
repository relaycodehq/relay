// @vitest-environment happy-dom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { flush, mount, update } from "../../../tests/unit/hook-harness";
import type { DraftImage } from "../images/draft-images";

const savedImages = new Map<string, DraftImage[]>();
const savedListeners = new Set<(key: string, images: DraftImage[]) => void>();
let saveImpl: ((key: string, images: DraftImage[]) => Promise<void>) | undefined;

vi.mock("../images/draft-images", () => ({
  loadDraftImages: async (key: string) => savedImages.get(key) ?? [],
  saveDraftImages: async (key: string, images: DraftImage[]) => {
    if (saveImpl) return saveImpl(key, images);
    if (images.length) savedImages.set(key, images);
    else savedImages.delete(key);
    savedListeners.forEach((fn) => fn(key, images));
  },
  onDraftImagesChanged: () => () => {},
  onDraftImagesSaved: (fn: (key: string, images: DraftImage[]) => void) => {
    savedListeners.add(fn);
    return () => savedListeners.delete(fn);
  },
  onDraftImageCount: () => () => {},
  draftImageCount: () => 0,
  draftsWithImages: () => [],
  readDraftImageCounts: async () => {},
}));

const img = (id: string): DraftImage => ({
  id,
  name: `${id}.png`,
  mimeType: "image/png",
  dataUrl: "data:image/png;base64,AA==",
});

beforeEach(() => {
  savedImages.clear();
  savedListeners.clear();
  saveImpl = undefined;
});

it("serializes removeImage calls through imageQueue so earlier saves cannot resurrect removed images", async () => {
  const { useDraftImages } = await import("./useDraftImages");
  savedImages.set("chat-draft:t1", [img("a"), img("b")]);
  const saves: Array<{ list: DraftImage[]; finish: () => void }> = [];
  saveImpl = (key, list) =>
    new Promise<void>((resolve) => {
      saves.push({
        list,
        finish: () => {
          if (list.length) savedImages.set(key, list);
          else savedImages.delete(key);
          savedListeners.forEach((fn) => fn(key, list));
          resolve();
        },
      });
    });

  const hook = mount(() => useDraftImages("chat-draft:t1", "", vi.fn()));
  await flush();
  expect(hook().images.map((i) => i.id)).toEqual(["a", "b"]);

  update(() => {
    hook().removeImage(img("a"));
    hook().removeImage(img("b"));
  });
  await flush();
  // Second removal waits behind the first save rather than racing concurrently.
  expect(saves).toHaveLength(1);
  expect(saves[0]!.list.map((i) => i.id)).toEqual(["b"]);

  await act(async () => {
    saves[0]!.finish();
  });
  await flush();
  expect(saves).toHaveLength(2);
  expect(saves[1]!.list).toEqual([]);

  await act(async () => {
    saves[1]!.finish();
  });
  await flush();
  expect(savedImages.get("chat-draft:t1")).toBeUndefined();
  expect(hook().images).toEqual([]);
});

it("serializes finishSketch behind take().restore() instead of wiping restored images", async () => {
  const { useDraftImages } = await import("./useDraftImages");
  savedImages.set("chat-draft:t2", [img("sent-1")]);
  const saves: Array<{ list: DraftImage[]; finish: () => void }> = [];
  saveImpl = (key, list) =>
    new Promise<void>((resolve) => {
      saves.push({
        list,
        finish: () => {
          if (list.length) savedImages.set(key, list);
          else savedImages.delete(key);
          savedListeners.forEach((fn) => fn(key, list));
          resolve();
        },
      });
    });

  const hook = mount(() => useDraftImages("chat-draft:t2", "", vi.fn()));
  await flush();
  const taken = hook().take();
  update(() => taken.dispatch());
  update(() => hook().reset([img("kept-2")]));

  const stale = hook();
  taken.restore();
  await flush();
  expect(saves).toHaveLength(1);

  const stroke = { color: "#f00", points: [{ x: 0, y: 0 }], widths: [2] };
  update(() =>
    stale.finishSketch(
      "kept-2",
      { past: [], present: [stroke], future: [] },
      { width: 100, height: 100 },
    ),
  );
  await flush();
  expect(saves).toHaveLength(1);

  await act(async () => {
    saves[0]!.finish();
  });
  await flush();
  expect(saves).toHaveLength(2);
  await act(async () => {
    saves[1]!.finish();
  });
  await flush();

  const stored = savedImages.get("chat-draft:t2") ?? [];
  expect(stored.map((i) => i.id)).toEqual(["sent-1", "kept-2"]);
  expect(stored[1]!.sketch?.strokes).toEqual([stroke]);
});
