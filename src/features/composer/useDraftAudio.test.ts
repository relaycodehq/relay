// @vitest-environment happy-dom
import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { flush, mount, update } from "../../../tests/unit/hook-harness";
import type { DraftAudio } from "../audio/draft-audio";

const savedAudio = new Map<string, DraftAudio[]>();
const savedListeners = new Set<(key: string, audio: DraftAudio[]) => void>();
let saveImpl: ((key: string, audio: DraftAudio[]) => Promise<void>) | undefined;

vi.mock("../audio/draft-audio", () => ({
  loadDraftAudio: async (key: string) => savedAudio.get(key) ?? [],
  saveDraftAudio: async (key: string, audio: DraftAudio[]) => {
    if (saveImpl) return saveImpl(key, audio);
    if (audio.length) savedAudio.set(key, audio);
    else savedAudio.delete(key);
    savedListeners.forEach((fn) => fn(key, audio));
  },
  onDraftAudioChanged: () => () => {},
  onDraftAudioSaved: (fn: (key: string, audio: DraftAudio[]) => void) => {
    savedListeners.add(fn);
    return () => savedListeners.delete(fn);
  },
  onDraftAudioCount: () => () => {},
  draftAudioCount: () => 0,
  draftsWithAudio: () => [],
  readDraftAudioCounts: async () => {},
}));

const clip = (id: string): DraftAudio => ({
  id,
  name: `${id}.wav`,
  mimeType: "audio/wav",
  sizeBytes: 4,
  dataUrl: "data:audio/wav;base64,AA==",
});

beforeEach(() => {
  savedAudio.clear();
  savedListeners.clear();
  saveImpl = undefined;
});

it("serializes removeAudio and clearAudio through audioQueue without resurrecting cleared clips", async () => {
  const { useDraftAudio } = await import("./useDraftAudio");
  savedAudio.set("chat-draft:a1", [clip("c1"), clip("c2")]);
  const saves: Array<{ list: DraftAudio[]; finish: () => void }> = [];
  saveImpl = (key, list) =>
    new Promise<void>((resolve) => {
      saves.push({
        list,
        finish: () => {
          if (list.length) savedAudio.set(key, list);
          else savedAudio.delete(key);
          savedListeners.forEach((fn) => fn(key, list));
          resolve();
        },
      });
    });

  const hook = mount(() => useDraftAudio("chat-draft:a1", vi.fn()));
  await flush();
  expect(hook().audio.map((c) => c.id)).toEqual(["c1", "c2"]);

  update(() => {
    hook().removeAudio(clip("c1"));
    hook().clearAudio();
  });
  await flush();
  expect(saves).toHaveLength(1);
  expect(saves[0]!.list.map((c) => c.id)).toEqual(["c2"]);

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
  expect(savedAudio.get("chat-draft:a1")).toBeUndefined();
  expect(hook().audio).toEqual([]);
});
