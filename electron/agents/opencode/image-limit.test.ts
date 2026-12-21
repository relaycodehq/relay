import type { SessionMessageInfo } from "@opencode/client";
import { describe, expect, it } from "vitest";
import { AcpRequestError } from "../acp/connection";
import {
  activeContextIds,
  dropFailedTail,
  imageLimitFromError,
  imagesToKeep,
  remapMessageIds,
  stripOldestImages,
} from "./image-limit";

const model = { providerID: "abliteration", id: "abliterated-model-large-flash" };

function toolImageMessage(
  id: string,
  created: number,
  name: string,
): SessionMessageInfo {
  return {
    type: "assistant",
    id,
    agent: "build",
    model,
    time: { created, completed: created + 10 },
    content: [
      {
        type: "tool",
        id: `call_${id}`,
        name: "read",
        time: { created, completed: created + 5 },
        state: {
          status: "completed",
          input: { path: name },
          content: [
            { type: "text", text: `Image read successfully: ${name}` },
            {
              type: "file",
              mime: "image/png",
              uri: `data:image/png;base64,${id}`,
              name,
            },
          ],
        },
      },
    ],
  };
}

function userMessage(
  id: string,
  created: number,
  text: string,
  files: NonNullable<
    Extract<SessionMessageInfo, { type: "user" }>["files"]
  > = [],
): SessionMessageInfo {
  return {
    type: "user",
    id,
    time: { created },
    text,
    files,
  };
}

describe("imageLimitFromError", () => {
  it("extracts explicit image limits across provider phrasings", () => {
    expect(
      imageLimitFromError(
        new AcpRequestError(
          -32603,
          "Internal error: This request has more images than the limit of 12. Send fewer images and try again.",
          null,
          "session/prompt",
        ),
      ),
    ).toEqual({ limit: 12 });

    expect(
      imageLimitFromError(new Error("At most 100 images are allowed per request.")),
    ).toEqual({ limit: 100 });

    expect(
      imageLimitFromError(new Error("Request contains more than 16 images.")),
    ).toEqual({ limit: 16 });

    expect(
      imageLimitFromError(
        new AcpRequestError(
          -32603,
          "Internal error",
          {
            error: {
              code: "media_count_exceeded",
              message: "Maximum of 20 images allowed",
            },
          },
          "session/prompt",
        ),
      ),
    ).toEqual({ limit: 20 });
  });

  it("matches generic image-count errors without a stated cap and ignores unrelated errors", () => {
    expect(
      imageLimitFromError(new Error("Provider error: too many images in request")),
    ).toEqual({});

    expect(
      imageLimitFromError(new Error("media_count_exceeded")),
    ).toEqual({});

    expect(
      imageLimitFromError(
        new Error("Internal error: Billing account is not in good standing."),
      ),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("Context length exceeded (128000 tokens).")),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("image size exceeds limit of 5 MB")),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("image download failed: max 3 retries")),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("image resolution exceeds max 4096px")),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("image limit is 5 MB")),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("image limit: 12MB")),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("image limit: 1024x1024")),
    ).toBeUndefined();

    expect(
      imageLimitFromError(new Error("images limit: 10 per minute")),
    ).toBeUndefined();
  });

  it("extracts explicit image-count limits written before or after 'image'", () => {
    expect(
      imageLimitFromError(new Error("image count limit: 8")),
    ).toEqual({ limit: 8 });

    expect(
      imageLimitFromError(new Error("image limit of 12 per request")),
    ).toEqual({ limit: 12 });

    expect(
      imageLimitFromError(new Error("max images: 10")),
    ).toEqual({ limit: 10 });

    expect(
      imageLimitFromError(new Error("maximum number of images is 16")),
    ).toEqual({ limit: 16 });
  });
});

describe("imagesToKeep", () => {
  it("leaves headroom under a known limit while guaranteeing progress", () => {
    expect(imagesToKeep(13, 0, 12)).toBe(6);
    expect(imagesToKeep(13, 2, 12)).toBe(4);
    expect(imagesToKeep(10, 8, 12)).toBe(0);
    expect(imagesToKeep(5, 12, 12)).toBe(0);
    expect(imagesToKeep(5, 13, 12)).toBe(-1);
    expect(imagesToKeep(2, 0, 1)).toBe(1);
    expect(imagesToKeep(4, 0, 12)).toBe(3);
  });

  it("drops at least half when the limit is unknown", () => {
    expect(imagesToKeep(10, 0)).toBe(5);
    expect(imagesToKeep(1, 0)).toBe(0);
    expect(imagesToKeep(0, 0)).toBe(0);
  });
});

describe("dropFailedTail", () => {
  it("drops a step-1 failed attempt's user prompt and error tail without marking work done", () => {
    const startedAt = 10_000;
    const messages: SessionMessageInfo[] = [
      toolImageMessage("msg_prev", 5_000, "shot-13.png"),
      {
        type: "assistant",
        id: "msg_old_err",
        agent: "build",
        model,
        time: { created: 5_100 },
        content: [],
        error: { type: "provider.invalid-request", message: "limit of 12" },
      },
      {
        type: "idle",
        id: "msg_old_idle",
        time: { created: 5_200 },
        outcome: "failed",
      },
      userMessage("msg_resume", 10_050, "Continue from where stopped"),
      {
        type: "assistant",
        id: "msg_err",
        agent: "build",
        model,
        time: { created: 10_100 },
        content: [],
        error: { type: "provider.invalid-request", message: "limit of 12" },
      },
      {
        type: "idle",
        id: "msg_idle",
        time: { created: 10_200 },
        outcome: "failed",
      },
    ];

    const result = dropFailedTail(messages, startedAt, "prompt");
    expect(result.didWork).toBe(false);
    expect(result.messages.map((m) => m.id)).toEqual(["msg_prev"]);
  });

  it("keeps the user prompt and completed assistant steps when failure happened mid-turn", () => {
    const startedAt = 10_000;
    const messages: SessionMessageInfo[] = [
      userMessage("msg_user", 10_010, "Inspect screenshots"),
      toolImageMessage("msg_step1", 10_200, "shot-13.png"),
      {
        type: "assistant",
        id: "msg_err",
        agent: "build",
        model,
        time: { created: 10_300 },
        content: [],
        error: { type: "provider.invalid-request", message: "limit of 12" },
      },
      {
        type: "idle",
        id: "msg_idle",
        time: { created: 10_310 },
        outcome: "failed",
      },
    ];

    const result = dropFailedTail(messages, startedAt, "prompt");
    expect(result.didWork).toBe(true);
    expect(result.messages.map((m) => m.id)).toEqual(["msg_user", "msg_step1"]);
  });
});

describe("stripOldestImages", () => {
  it("replaces only the oldest images in active context while keeping newer and non-image files", () => {
    const preCompaction = toolImageMessage("msg_old", 1_000, "old.png");
    const compaction: SessionMessageInfo = {
      type: "compaction",
      id: "msg_compact",
      time: { created: 2_000 },
      status: "completed",
      reason: "auto",
      summary: "Summary",
      recent: "",
      metadata: { keepID: "msg_old" },
    };
    const userWithFiles = userMessage("msg_u1", 3_000, "Look at these", [
      {
        data: "base64-img-1",
        mime: "image/png",
        name: "ui.png",
        source: { type: "inline" },
      },
      {
        data: "base64-pdf",
        mime: "application/pdf",
        name: "spec.pdf",
        source: { type: "inline" },
      },
    ]);
    const tool1 = toolImageMessage("msg_t1", 4_000, "shot-1.png");
    const tool2 = toolImageMessage("msg_t2", 5_000, "shot-2.png");
    const messages = [preCompaction, compaction, userWithFiles, tool1, tool2];

    const activeIds = activeContextIds(messages);
    expect(activeIds.has("msg_old")).toBe(false);
    expect(activeIds.has("msg_compact")).toBe(true);

    const { messages: trimmed, stripped, activeImages } = stripOldestImages(
      messages,
      activeIds,
      1,
    );
    expect(activeImages).toBe(3);
    expect(stripped).toBe(2);

    // Pre-compaction image untouched.
    const oldPart = (
      trimmed[0] as Extract<SessionMessageInfo, { type: "assistant" }>
    ).content[0];
    expect(oldPart.type === "tool" && oldPart.state.status === "completed").toBe(
      true,
    );
    if (oldPart.type === "tool" && oldPart.state.status === "completed")
      expect(oldPart.state.content[1].type).toBe("file");

    // User image stripped, PDF kept, note appended to text.
    const trimmedUser = trimmed[2] as Extract<
      SessionMessageInfo,
      { type: "user" }
    >;
    expect(trimmedUser.files?.map((f) => f.name)).toEqual(["spec.pdf"]);
    expect(trimmedUser.text).toContain("ui.png");

    // First active tool image replaced with text; newest tool image preserved.
    const part1 = (
      trimmed[3] as Extract<SessionMessageInfo, { type: "assistant" }>
    ).content[0];
    if (part1.type === "tool" && part1.state.status === "completed")
      expect(part1.state.content[1]).toEqual({
        type: "text",
        text: "[Earlier image (shot-1.png) omitted to stay within the model's image limit]",
      });

    const part2 = (
      trimmed[4] as Extract<SessionMessageInfo, { type: "assistant" }>
    ).content[0];
    if (part2.type === "tool" && part2.state.status === "completed")
      expect(part2.state.content[1].type).toBe("file");
  });
});

describe("remapMessageIds", () => {
  it("generates fresh message IDs and updates cross-references like keepID", () => {
    const messages: SessionMessageInfo[] = [
      userMessage("msg_orig_1", 1_000, "hello"),
      {
        type: "compaction",
        id: "msg_orig_2",
        time: { created: 2_000 },
        status: "completed",
        reason: "auto",
        summary: "summary",
        recent: "",
        metadata: { keepID: "msg_orig_1" },
      },
    ];

    const remapped = remapMessageIds(messages);
    expect(remapped[0].id).not.toBe("msg_orig_1");
    expect(remapped[1].id).not.toBe("msg_orig_2");
    expect(remapped[1].metadata?.keepID).toBe(remapped[0].id);
  });
});
