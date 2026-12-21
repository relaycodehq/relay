// A phone's send of a draft this computer holds part of: the phone sends its
// text and settings, and this page adds what only it has (screenshots, code
// references, a selected line, a new thread's scope and branch), then sends.
// It runs in the main window's page, or in a hidden one the main process
// opens while Relay sits in the menubar alone.
import { api } from "../../lib/api";
import { threadDraftKey } from "../../lib/thread-storage";
import { numberImages } from "../../../shared/image-refs";
import {
  draftThread,
  newDraftProject,
  type HeldSend,
  type HeldSendResult,
} from "../../../shared/drafts";
import type { ProjectChatSend } from "../../../shared/projects";
import { flattenSketch } from "../images/sketch";
import { loadDraftImages, saveDraftImages } from "../images/draft-images";
import {
  audioSendItems,
  loadDraftAudio,
  saveDraftAudio,
} from "../audio/draft-audio";
import {
  clearDraftAttachments,
  loadDraftAttachments,
  withAttachments,
} from "./draft-attachments";
import {
  draftWorktreeBranch,
  draftWorktreeStart,
  forgetNewThread,
  loadDraftLinks,
  loadDraftScope,
  loadDraftWorkspace,
} from "./drafts";
import { quietly } from "./draft-sync";
import { threadStillThere } from "./draft-send";
import { errorMessage } from "../../../shared/error-message";

// A thread made for a message that then failed takes that message's retry.
// Phones send a retry under the message's id; a new message in the same
// new-thread slot gets a thread of its own.
const started = new Map<string, string>();
const attemptOf = (key: string, send: ProjectChatSend) => `${key}\n${send.id}`;

/** The thread this message's failed send made, unless it has gone since. */
async function threadFromFailedSend(key: string, attempt: string) {
  const thread = started.get(attempt);
  const projectId = newDraftProject(key);
  if (!thread || !projectId) return thread;
  if (await threadStillThere(projectId, thread)) return thread;
  started.delete(attempt);
  return undefined;
}

/** Answers the phones' sends the main process hands this page, and those it held while none was open. */
export function followHeldSends() {
  if (!api.onDraftSend) return;
  const taken = new Set<string>();
  const take = (request: HeldSend) => {
    if (taken.has(request.id)) return;
    taken.add(request.id);
    void sendHeld(request)
      .catch((e): HeldSendResult => ({
        error: errorMessage(e),
      }))
      .then((result) => api.finishDraftSend(request.id, result))
      .catch((e) => console.warn("Couldn't report a phone's draft send:", e));
  };
  const stop = api.onDraftSend(take);
  void api
    .waitingDraftSends()
    .then((waiting) => waiting.forEach(take))
    .catch(() => {});
  return stop;
}

async function sendHeld({
  key,
  chatId,
  send,
}: HeldSend): Promise<HeldSendResult> {
  const composer = threadDraftKey(key);
  const thread = draftThread(key)?.chatId ?? key;
  const reply = !!draftThread(key)?.root;
  const [own, ownAudio] = await Promise.all([
    loadDraftImages(composer).catch(() => []),
    loadDraftAudio(composer).catch(() => []),
  ]);
  // The phone's photos go after this computer's screenshots, which its tokens name.
  const outgoing = numberImages(send.body, [
    ...own,
    ...(send.images ?? []).map((image) => ({ ...image, n: undefined })),
  ]);
  const images = await Promise.all(
    outgoing.images.map((image) =>
      "sketch" in image ? flattenSketch(image) : image,
    ),
  );
  const audio = [...audioSendItems(ownAudio), ...(send.audio ?? [])];
  const attachments = reply ? undefined : loadDraftAttachments(thread);
  const base: ProjectChatSend = {
    ...send,
    body: outgoing.text,
    images: images.map(({ name, mimeType, dataUrl, browser }) => ({
      name,
      mimeType,
      dataUrl,
      ...(browser ? { browser } : {}),
    })),
    ...(audio.length ? { audio } : {}),
  };
  const value = attachments
    ? { ...withAttachments(base, attachments), id: send.id }
    : base;
  const attempt = attemptOf(key, send);
  let target = chatId ?? (await threadFromFailedSend(key, attempt));
  if (!target) {
    target = await createHeldThread(key);
    started.set(attempt, target);
  }
  await api.sendProjectChat(target, value);
  started.delete(attempt);
  // What went goes; the computer drops the draft itself once this answers.
  const sent = new Set(
    outgoing.images.flatMap((image) => ("id" in image ? [image.id] : [])),
  );
  const sentAudio = new Set(ownAudio.map((clip) => clip.id));
  await quietly(thread, async () => {
    if (attachments) clearDraftAttachments(thread, attachments);
    await loadDraftImages(composer)
      .then((now) =>
        saveDraftImages(
          composer,
          now.filter((image) => !sent.has(image.id)),
        ),
      )
      .catch(() => {});
    await loadDraftAudio(composer)
      .then((now) =>
        saveDraftAudio(
          composer,
          now.filter((clip) => !sentAudio.has(clip.id)),
        ),
      )
      .catch(() => {});
    if (!chatId) forgetNewThread(key);
  });
  return { chatId: target };
}

async function createHeldThread(key: string) {
  const projectId = newDraftProject(key);
  const project = (await api.projects()).find((p) => p.id === projectId);
  if (!project) throw new Error("That project isn't in Relay anymore.");
  const scope = loadDraftScope(key);
  // A review starts from its setup, not from a message.
  if (scope.kind === "review")
    throw new Error("Start that review on the computer.");
  const made = await api.createProjectChat(
    project.id,
    scope,
    scope.kind === "project" ? loadDraftWorkspace(key, project) : undefined,
    scope.kind === "project" ? draftWorktreeBranch(key, project) : undefined,
    loadDraftLinks(key),
    scope.kind === "project" ? draftWorktreeStart(key, project) : undefined,
  );
  return made.id;
}
