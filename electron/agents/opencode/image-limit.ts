import type {
  SessionMessageInfo,
  SessionTransferData,
} from "@opencode/client";
import { randomUUID } from "node:crypto";
import { errorMessage } from "../../../shared/error-message";
import { AcpRequestError } from "../acp/connection";
import type { NativeClient } from "./client";

/** Maximum times one turn trims older images before giving up. */
export const MAX_IMAGE_LIMIT_RETRIES = 6;

export const CONTINUE_AFTER_IMAGE_TRIM_PROMPT =
  "Older images were omitted from the conversation history to stay within the model's image limit. Continue from where you left off.";

const NON_COUNT_SUFFIX =
  "(?![\\s-]*(?:(?:kb|mb|gb|tb|bytes?|px|pixels?|tokens?|retr(?:y|ies)|sec(?:onds?)?|ms|min(?:utes?)?|s)\\b|x\\d|per\\s+(?:sec(?:ond)?|min(?:ute)?|hour|day)\\b))";

const EXPLICIT_LIMIT_PATTERNS = [
  /more images than (?:the )?limit of (\d+)/i,
  /(?:at most|maximum(?: of)?|max(?:imum)?(?: number of)?|no more than|more than|up to|limit of) (\d+) images?\b/i,
  new RegExp(
    `\\bimages?(?:\\s+count)?(?:\\s+per\\s+(?:request|message|turn|prompt))?\\s+(?:exceeds?\\s+(?:the\\s+)?)?(?:limit|max(?:imum)?)(?:\\s+(?:of|is)|\\s*:)?\\s*\\(?(\\d+)(?!\\d)\\)?${NON_COUNT_SUFFIX}`,
    "i",
  ),
  new RegExp(
    `\\b(?:max(?:imum)?(?:\\s+number\\s+of)?|limit\\s+of)\\s+images?(?:\\s+allowed)?(?:\\s+(?:is|of)|\\s*:)?\\s*\\(?(\\d+)(?!\\d)\\)?${NON_COUNT_SUFFIX}`,
    "i",
  ),
];

const GENERIC_LIMIT_PATTERNS = [
  /\bmedia_count_exceeded\b/i,
  /\btoo many images\b/i,
  /exceeds? (?:the )?max(?:imum)? (?:number of )?images\b/i,
];

export type ImageLimitHit = {
  /** Reported per-request image cap, when the provider stated one. */
  limit?: number;
};

function errorTextOf(error: unknown): string {
  const parts = [errorMessage(error)];
  if (error instanceof AcpRequestError && error.data !== undefined) {
    if (typeof error.data === "string") parts.push(error.data);
    else {
      try {
        parts.push(JSON.stringify(error.data).slice(0, 4000));
      } catch {
        // Unserializable error metadata adds nothing useful.
      }
    }
  }
  return parts.join("\n");
}

/** Whether `error` is a provider rejecting the request for carrying too many images. */
export function imageLimitFromError(error: unknown): ImageLimitHit | undefined {
  const text = errorTextOf(error);
  for (const pattern of EXPLICIT_LIMIT_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const limit = Number(match[1]);
    if (Number.isInteger(limit) && limit >= 1) return { limit };
  }
  if (GENERIC_LIMIT_PATTERNS.some((pattern) => pattern.test(text))) return {};
  return undefined;
}

/**
 * How many historical images to keep in the active context after trimming.
 * Returns -1 when the incoming message alone exceeds the model's image limit.
 */
export function imagesToKeep(
  activeImages: number,
  incomingImages: number,
  limit?: number,
): number {
  if (limit !== undefined) {
    const maxHistory = limit - incomingImages;
    if (maxHistory < 0) return -1;
    if (activeImages <= 0) return 0;
    // Leave roughly half the limit as headroom so the next image read doesn't trip immediately.
    const targetTotal = Math.max(1, Math.floor(limit / 2));
    const withHeadroom = Math.max(0, targetTotal - incomingImages);
    return Math.min(maxHistory, withHeadroom, activeImages - 1);
  }
  if (activeImages <= 0) return 0;
  return Math.floor(activeImages / 2);
}

export function isImageMime(
  mime?: string | null,
  uriOrData?: string | null,
): boolean {
  if (typeof mime === "string" && mime.toLowerCase().startsWith("image/"))
    return true;
  if (
    typeof uriOrData === "string" &&
    uriOrData.toLowerCase().startsWith("data:image/")
  )
    return true;
  return false;
}

function omittedImageNote(name?: string | null) {
  return name
    ? `[Earlier image (${name}) omitted to stay within the model's image limit]`
    : "[Earlier image omitted to stay within the model's image limit]";
}

/** User-facing trace note explaining why older images were dropped. */
export function imageTrimmedNote(stripped: number, limit?: number) {
  const noun = stripped === 1 ? "1 older image" : `${stripped} older images`;
  const why = limit
    ? `the model's ${limit}-image limit`
    : "the model's image limit";
  return `Omitted ${noun} from OpenCode's history to stay within ${why}.`;
}

/** Message IDs OpenCode sends to the model; falls back to messages from the last completed compaction onward. */
export function activeContextIds(
  messages: SessionMessageInfo[],
  context?: SessionMessageInfo[],
): Set<string> {
  if (context?.length) return new Set(context.map((m) => m.id));
  let start = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.type === "compaction" && message.status === "completed") {
      start = i;
      break;
    }
  }
  return new Set(messages.slice(start).map((m) => m.id));
}

function isFailedTail(message: SessionMessageInfo) {
  if (message.type === "idle") return true;
  if (
    message.type === "assistant" &&
    !!message.error &&
    message.content.length === 0
  )
    return true;
  return message.type === "compaction" && message.status === "failed";
}

/**
 * Strips trailing error/idle markers from the failed attempt, and drops the
 * attempt's user message when nothing ran after it so retrying the prompt
 * doesn't duplicate it.
 */
export function dropFailedTail(
  messages: SessionMessageInfo[],
  attemptStartedAt: number,
  jobKind: "prompt" | "compact" | "adopt",
): { messages: SessionMessageInfo[]; didWork: boolean } {
  const cutoff = attemptStartedAt - 1000;
  const didWork =
    jobKind === "adopt" ||
    (jobKind === "prompt" &&
      messages.some(
        (m) =>
          m.type === "assistant" &&
          m.time.created >= cutoff &&
          m.content.length > 0,
      ));
  const kept = [...messages];
  while (kept.length > 0 && isFailedTail(kept.at(-1)!)) kept.pop();
  if (jobKind === "prompt" && !didWork) {
    const last = kept.at(-1);
    if (last?.type === "user" && last.time.created >= cutoff) {
      kept.pop();
      while (kept.length > 0 && isFailedTail(kept.at(-1)!)) kept.pop();
    }
  }
  return { messages: kept, didWork };
}

type ImageSlot =
  | { kind: "user-file"; messageIndex: number; fileIndex: number }
  | {
      kind: "tool-file";
      messageIndex: number;
      partIndex: number;
      contentIndex: number;
    };

function findActiveImages(
  messages: SessionMessageInfo[],
  activeIds: Set<string>,
): ImageSlot[] {
  const slots: ImageSlot[] = [];
  for (let mi = 0; mi < messages.length; mi++) {
    const message = messages[mi];
    if (!activeIds.has(message.id)) continue;
    if (message.type === "user" && message.files?.length) {
      for (let fi = 0; fi < message.files.length; fi++) {
        const file = message.files[fi];
        if (isImageMime(file.mime, file.data))
          slots.push({ kind: "user-file", messageIndex: mi, fileIndex: fi });
      }
      continue;
    }
    if (message.type !== "assistant") continue;
    for (let pi = 0; pi < message.content.length; pi++) {
      const part = message.content[pi];
      if (part.type !== "tool") continue;
      if (part.state.status !== "completed" && part.state.status !== "error")
        continue;
      const content = part.state.content;
      if (!Array.isArray(content)) continue;
      for (let ci = 0; ci < content.length; ci++) {
        const item = content[ci];
        if (item.type === "file" && isImageMime(item.mime, item.uri))
          slots.push({
            kind: "tool-file",
            messageIndex: mi,
            partIndex: pi,
            contentIndex: ci,
          });
      }
    }
  }
  return slots;
}

/** Replaces the oldest images in active context with short text notes, keeping the newest `keep`. */
export function stripOldestImages(
  messages: SessionMessageInfo[],
  activeIds: Set<string>,
  keep: number,
): { messages: SessionMessageInfo[]; stripped: number; activeImages: number } {
  const cloned = structuredClone(messages);
  const slots = findActiveImages(cloned, activeIds);
  const toStrip = Math.max(0, slots.length - Math.max(0, keep));
  if (toStrip === 0)
    return { messages: cloned, stripped: 0, activeImages: slots.length };

  const removedUserFiles = new Map<number, Set<number>>();
  for (const slot of slots.slice(0, toStrip)) {
    if (slot.kind === "user-file") {
      let indices = removedUserFiles.get(slot.messageIndex);
      if (!indices) {
        indices = new Set<number>();
        removedUserFiles.set(slot.messageIndex, indices);
      }
      indices.add(slot.fileIndex);
      continue;
    }
    const message = cloned[slot.messageIndex];
    if (message.type !== "assistant") continue;
    const part = message.content[slot.partIndex];
    if (
      part?.type !== "tool" ||
      (part.state.status !== "completed" && part.state.status !== "error") ||
      !part.state.content
    )
      continue;
    const item = part.state.content[slot.contentIndex];
    if (item?.type === "file")
      part.state.content[slot.contentIndex] = {
        type: "text",
        text: omittedImageNote(item.name),
      };
  }

  for (const [messageIndex, indices] of removedUserFiles) {
    const message = cloned[messageIndex];
    if (message.type !== "user" || !message.files) continue;
    const notes: string[] = [];
    message.files = message.files.filter((file, index) => {
      if (!indices.has(index)) return true;
      notes.push(omittedImageNote(file.name));
      return false;
    });
    if (notes.length)
      message.text = message.text
        ? `${message.text}\n${notes.join("\n")}`
        : notes.join("\n");
  }

  return { messages: cloned, stripped: toStrip, activeImages: slots.length };
}

/**
 * OpenCode rejects importing messages whose IDs already exist in its database.
 * Generate fresh IDs and rewrite any cross-references (such as compaction `keepID`).
 */
export function remapMessageIds(
  messages: SessionMessageInfo[],
): SessionMessageInfo[] {
  const idMap = new Map<string, string>();
  for (const message of messages)
    idMap.set(message.id, `msg_${randomUUID().replaceAll("-", "")}`);

  const rewrite = (value: unknown): unknown => {
    if (typeof value === "string")
      return value.length < 128 ? (idMap.get(value) ?? value) : value;
    if (Array.isArray(value)) return value.map(rewrite);
    if (!value || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) out[key] = rewrite(entry);
    return out;
  };

  return messages.map((message) => rewrite(message) as SessionMessageInfo);
}

export type TrimSessionImagesOptions = {
  sessionID: string;
  cwd: string;
  limit?: number;
  attemptStartedAt: number;
  jobKind: "prompt" | "compact" | "adopt";
  incomingImages: number;
  signal: AbortSignal;
};

export type TrimImageResult =
  | {
      trimmed: true;
      sessionId: string;
      stripped: number;
      kept: number;
      didWork: boolean;
    }
  | { trimmed: false; reason: "none" }
  | {
      trimmed: false;
      reason: "incomingExceedsLimit";
      limit: number;
      incoming: number;
    };

/**
 * Exports an OpenCode session whose active context exceeded the model's image
 * limit, omits the oldest images, and imports it as a fresh session ready to
 * resume over ACP.
 */
export async function trimSessionImages(
  client: NativeClient,
  options: TrimSessionImagesOptions,
): Promise<TrimImageResult> {
  const { sessionID, cwd, limit, attemptStartedAt, jobKind, signal } = options;
  const [exported, context] = await Promise.all([
    client.session.export({ sessionID }, { signal }),
    client.session.context({ sessionID }, { signal }).catch(() => undefined),
  ]);
  const { messages: trimmedTail, didWork } = dropFailedTail(
    exported.messages,
    attemptStartedAt,
    jobKind,
  );
  const retryIncomingImages =
    didWork || jobKind === "compact" ? 0 : options.incomingImages;
  const activeIds = activeContextIds(trimmedTail, context);
  const activeImages = findActiveImages(trimmedTail, activeIds).length;
  const keep = imagesToKeep(activeImages, retryIncomingImages, limit);
  if (keep < 0 && limit !== undefined)
    return {
      trimmed: false,
      reason: "incomingExceedsLimit",
      limit,
      incoming: retryIncomingImages,
    };
  if (activeImages === 0 || keep >= activeImages)
    return { trimmed: false, reason: "none" };

  const { messages: strippedMessages, stripped } = stripOldestImages(
    trimmedTail,
    activeIds,
    keep,
  );
  if (stripped === 0) return { trimmed: false, reason: "none" };

  const messages = remapMessageIds(strippedMessages);
  const info = cleanedSessionInfo(exported.info, cwd);
  const imported = await client.session.import(
    {
      info,
      messages,
      location: { directory: cwd },
    },
    { signal },
  );
  if (imported.location.directory !== cwd) {
    await client.session.move(
      { sessionID: imported.id, directory: cwd },
      { signal },
    );
    await client.session.wait({ sessionID: imported.id }, { signal });
  }
  return {
    trimmed: true,
    sessionId: imported.id,
    stripped,
    kept: activeImages - stripped,
    didWork,
  };
}

function cleanedSessionInfo(
  info: SessionTransferData["info"],
  cwd: string,
): SessionTransferData["info"] {
  const { fork: _fork, revert: _revert, ...rest } = info;
  return {
    ...rest,
    id: `ses_${randomUUID().replaceAll("-", "")}`,
    location: { directory: cwd },
  };
}
