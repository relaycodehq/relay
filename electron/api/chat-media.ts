import { dirname } from "node:path";
import { shell } from "electron";
import { z } from "zod";
import { idSchema } from "../../shared/validation";
import { mediaUrl } from "../media";
import { messageIdSchema, takes, type ApiContext } from "./context";

const mediaPathSchema = z.string().min(1).max(500);

/** The pictures and videos a thread's messages hold, read or show. */
export function chatMediaHandlers({ projectChats }: ApiContext) {
  const playback = (kind: "audio" | "video") =>
    takes(
      [idSchema, idSchema, mediaPathSchema],
      async (id, messageId, path) => {
        const full = await projectChats.files.playbackPath(
          id,
          messageId,
          path,
          kind,
        );
        return mediaUrl(full, dirname(full));
      },
    );
  return {
    projectChatImage: takes([idSchema, idSchema], (id, imageId) =>
      projectChats.files.image(id, imageId),
    ),
    projectChatAudio: takes([idSchema, idSchema], async (id, audioId) => {
      const { path, mimeType } = await projectChats.files.audioFile(
        id,
        audioId,
      );
      return mediaUrl(path, dirname(path), mimeType);
    }),
    projectChatAudioPart: takes(
      [idSchema, idSchema, z.number().int().min(0)],
      (id, audioId, offset) =>
        projectChats.files.audioPart(id, audioId, offset),
    ),
    projectChatQueuedImages: takes([idSchema, idSchema], (id, messageId) =>
      projectChats.queuedImages(id, messageId),
    ),
    projectChatQueuedAudio: takes([idSchema, idSchema], (id, messageId) =>
      projectChats.reads.queuedAudio(id, messageId),
    ),
    projectChatReadImage: takes(
      [idSchema, idSchema, mediaPathSchema],
      (id, messageId, path) =>
        projectChats.files.readImage(id, messageId, path),
    ),
    projectChatAnswerAudio: playback("audio"),
    projectChatVideo: playback("video"),
    projectChatVideoPart: takes(
      [idSchema, idSchema, mediaPathSchema, z.number().int().min(0)],
      (id, messageId, path, offset) =>
        projectChats.files.videoPart(id, messageId, path, offset),
    ),
    projectChatPreviewShot: takes(
      [idSchema, messageIdSchema],
      (id, messageId) => projectChats.files.previewShot(id, messageId),
    ),
    revealProjectChatReadImage: takes(
      [idSchema, idSchema, mediaPathSchema],
      async (id, messageId, path) => {
        shell.showItemInFolder(
          await projectChats.files.revealImagePath(id, messageId, path),
        );
      },
    ),
  };
}
