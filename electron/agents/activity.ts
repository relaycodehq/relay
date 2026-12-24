import { keptSteps, type ChecklistStep } from "../../shared/agent-checklist";
import type { AgentActivity } from "../../shared/projects";
import { isImagePath } from "../../shared/answer-images";
import { relayToolLabel } from "../relay-mcp";
import { foundNothing, writtenByCommand } from "../../shared/call-actions";
import { claudeWritten, codexWritten } from "./written-code";

function codexStatus(method: string, item: Record<string, unknown>) {
  if (codexItemFailed(item)) return "failed";
  return method === "item/started" ? "running" : "complete";
}

function codexItemFailed(item: Record<string, unknown>) {
  const exitCode = typeof item.exitCode === "number" ? item.exitCode : undefined;
  const searchedEmpty =
    typeof item.command === "string" && exitCode !== undefined && foundNothing(item.command, exitCode);
  if (searchedEmpty) return false;
  return (
    item.status === "failed" ||
    item.status === "declined" ||
    item.success === false ||
    item.failure != null ||
    (exitCode !== undefined && exitCode !== 0)
  );
}

/**
 * Keep a small, local-only activity trace: no raw tool arguments, but what a
 * call wrote, capped, for its row to show (electron/agents/written-code).
 */
export function codexActivity(
  method: string,
  value: unknown,
): AgentActivity | undefined {
  if (method !== "item/started" && method !== "item/completed") return;
  if (!value || typeof value !== "object") return;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string") return;
  const status = codexStatus(method, item);
  const base = { id: item.id.slice(0, 180), status } as const;
  if (item.type === "commandExecution" && typeof item.command === "string") {
    const written = writtenByCommand(item.command);
    return {
      ...base,
      kind: "command",
      label: item.command.slice(0, 500),
      ...(typeof item.aggregatedOutput === "string"
        ? { detail: item.aggregatedOutput.slice(-8000) }
        : {}),
      ...(written.length ? { written } : {}),
    };
  }
  if (item.type === "fileChange" && Array.isArray(item.changes))
    return codexFileChange(base, item.changes);
  if (item.type === "imageView" && typeof item.path === "string")
    return { ...base, kind: "read", label: item.path.slice(0, 500) };
  // The picture comes as base64 too; only the copy Codex saved is kept.
  if (item.type === "imageGeneration")
    return {
      ...base,
      kind: "tool",
      label:
        status === "running"
          ? "Generating an image"
          : status === "failed"
            ? "Image generation"
            : "Generated an image",
      ...(status === "complete" &&
      typeof item.savedPath === "string" &&
      isImagePath(item.savedPath)
        ? { image: item.savedPath }
        : {}),
    };
  if (
    (item.type === "mcpToolCall" || item.type === "dynamicToolCall") &&
    typeof item.tool === "string"
  ) {
    const output = toolOutput(item);
    return {
      ...base,
      kind: "tool",
      ...(typeof item.server === "string"
        ? mcpCall(item.server, item.tool)
        : { label: item.tool.slice(0, 500) }),
      ...(output ? { detail: output.slice(-8000) } : {}),
    };
  }
  if (item.type === "webSearch") {
    const action = (item.action ?? {}) as Record<string, unknown>;
    const label = [
      item.query,
      action.query,
      Array.isArray(action.queries) ? action.queries[0] : undefined,
      action.url,
    ].find((v): v is string => typeof v === "string" && !!v.trim());
    const found = Array.isArray(item.results)
      ? item.results.flatMap((r) => {
          const hit = (r ?? {}) as Record<string, unknown>;
          const line = [hit.title, hit.url]
            .filter((v) => typeof v === "string" && v)
            .join(" · ");
          return line ? [line] : [];
        })
      : [];
    return {
      ...base,
      kind: "web",
      label: (label ?? "Searched the web").slice(0, 500),
      ...(found.length ? { detail: found.join("\n").slice(0, 8000) } : {}),
    };
  }
  // Codex compacting on its own mid-turn; its summary is encrypted, so there is no text to keep.
  if (item.type === "contextCompaction")
    return {
      ...base,
      kind: "tool",
      label: status === "running" ? "Compacting context" : "Context compacted",
    };
}

/** A Codex patch: named by its first path, every path in `detail`, the diffs kept to show. */
function codexFileChange(
  base: Pick<AgentActivity, "id" | "status">,
  changes: unknown[],
): AgentActivity {
  const paths = changes
    .flatMap((v) => {
      const path = (v as { path?: unknown } | null)?.path;
      return typeof path === "string" ? [path.slice(0, 500)] : [];
    })
    .slice(0, 30);
  const written = codexWritten(changes);
  return {
    ...base,
    kind: "file",
    label:
      paths.length > 1
        ? `${paths[0]} +${paths.length - 1} more`
        : (paths[0] ?? "Changed files"),
    detail: paths.join("\n"),
    ...(written.length ? { written } : {}),
  };
}

/** What an MCP or dynamic tool call answered, its text only, or why it failed. */
function toolOutput(item: Record<string, unknown>) {
  // Sound receipts can contain signed downloads and private continuation IDs.
  if (
    item.server === "codex_apps" &&
    typeof item.tool === "string" &&
    item.tool.startsWith("sound.")
  )
    return;
  const error = item.error as { message?: unknown } | null | undefined;
  if (typeof error?.message === "string" && error.message) return error.message;
  const result = item.result as { content?: unknown } | null | undefined;
  const parts = Array.isArray(result?.content)
    ? result.content
    : Array.isArray(item.contentItems)
      ? item.contentItems
      : [];
  return parts
    .flatMap((part) =>
      part &&
      (part.type === "text" || part.type === "inputText") &&
      typeof part.text === "string"
        ? [part.text]
        : [],
    )
    .join("\n");
}

const checklistMarks: Record<ChecklistStep["state"], string> = {
  done: "✓",
  now: "→",
  next: "○",
  failed: "✗",
};

const codexStepStates: Record<string, ChecklistStep["state"]> = {
  completed: "done",
  inProgress: "now",
};

/** The checklist as the text a row opens to. */
export const checklistDetail = (steps: ChecklistStep[]) =>
  steps
    .map((step) => `${checklistMarks[step.state]} ${step.text}`)
    .join("\n")
    .slice(0, 8000);

/**
 * A Codex `turn/plan/updated` as Claude's TodoWrite reads: one "Updated the
 * plan" row, its steps in `detail`. `key` tells updates apart; undefined when
 * there's no plan to read, and an empty checklist when it holds no steps.
 */
export function codexPlanActivity(
  key: string,
  value: unknown,
): AgentActivity | undefined {
  const plan = (value as { plan?: unknown } | null)?.plan;
  if (!Array.isArray(plan)) return;
  const steps = keptSteps(
    plan.flatMap((s): ChecklistStep[] =>
      typeof s?.step === "string"
        ? [{ text: s.step, state: codexStepStates[s.status] ?? "next" }]
        : [],
    ),
  ) ?? [];
  return {
    id: key.slice(0, 180),
    kind: "tool",
    label: "Updated progress",
    status: "complete",
    detail: checklistDetail(steps),
    checklist: steps,
  };
}

/** A plan update shows once, as a row of its own, unless it changed nothing. */
export class CodexPlanRows {
  private last = new Map<string, string>();
  private count = 0;

  /** The row for `scope`'s update, or undefined when it repeats the last one. */
  update(scope: string, params: unknown) {
    const row = codexPlanActivity(`plan:${scope}:${this.count + 1}`, params);
    if (!row || this.last.get(scope) === row.detail) return;
    // An empty plan clears one shown before; with none, there's nothing to say.
    if (!row.checklist?.length && !this.last.has(scope)) return;
    this.count++;
    this.last.set(scope, row.detail!);
    return row;
  }
}

/** An MCP call's label and which server's tool it was. */
export function mcpCall(server: string, tool: string) {
  const label =
    (server === "relay" && relayToolLabel(tool)) || `${server}: ${tool}`;
  return {
    label: label.slice(0, 500),
    mcp: { server: server.slice(0, 120), tool: tool.slice(0, 120) },
  };
}

/** Claude's tools that write a file, by the input field that names it. */
const claudeFileTools: Record<string, string> = {
  Edit: "file_path",
  MultiEdit: "file_path",
  Write: "file_path",
  NotebookEdit: "notebook_path",
};

/**
 * The shell command a Claude call runs, whole; empty for any other call.
 * Read off the input rather than the tool's name: Bash has a PowerShell
 * sibling on Windows, and the next shell tool shouldn't show up as its name.
 */
export function claudeCommand(name: string, value: unknown) {
  if (name.startsWith("mcp__") || !value || typeof value !== "object")
    return "";
  const command = (value as Record<string, unknown>).command;
  return typeof command === "string" ? command.trim() : "";
}

/** The shell command a Codex item runs, whole; empty for any other item. */
export function codexCommand(item: Record<string, unknown>) {
  if (item.type !== "commandExecution") return "";
  return typeof item.command === "string" ? item.command : "";
}

/** Name a Claude tool call by what it touched, not by the tool or its raw input. */
export function claudeActivity(
  id: string,
  name: string,
  value: unknown,
): AgentActivity {
  const input =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const text = (key: string) =>
    typeof input[key] === "string" ? (input[key] as string).trim() : "";
  const written = claudeWritten(name, input);
  const call = (kind: AgentActivity["kind"], label: string) => ({
    id: id.slice(0, 180),
    status: "running" as const,
    kind,
    label: (label || name).slice(0, 500),
    ...(written.length ? { written } : {}),
  });
  if (Object.hasOwn(claudeFileTools, name))
    return call("file", text(claudeFileTools[name]));
  const command = claudeCommand(name, input);
  if (command) return call("command", command);
  switch (name) {
    case "Read":
      return call("read", text("file_path"));
    case "Grep":
    case "Glob":
      return call(
        "search",
        [text("pattern"), text("path") && `in ${text("path")}`]
          .filter(Boolean)
          .join(" "),
      );
    case "WebSearch":
      return call("web", text("query"));
    case "WebFetch":
      return call("web", text("url"));
    case "Task":
    case "Agent":
      return call("agent", text("description"));
    case "TodoWrite":
    case "TaskCreate":
    case "TaskUpdate":
      return call("tool", "Updated progress");
    case "TaskList":
    case "TaskGet":
      return call("tool", "Checked progress");
    // Claude's advisor runs server-side; its advice comes back encrypted.
    case "advisor":
      return call("tool", "Asked the advisor");
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  return mcp
    ? { ...call("tool", name), ...mcpCall(mcp[1]!, mcp[2]!) }
    : call("tool", name);
}

/** Every path a Codex patch writes, a rename's new name included. */
export function codexEditedPaths(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((change) => {
    if (!change || typeof change.path !== "string") return [];
    const moved = change.kind?.move_path;
    return typeof moved === "string" ? [change.path, moved] : [change.path];
  });
}

/** The file a Claude edit tool writes, if the call is one. */
export function claudeEditedPaths(name: string, value: unknown): string[] {
  if (!Object.hasOwn(claudeFileTools, name) || !value) return [];
  const path = (value as Record<string, unknown>)[claudeFileTools[name]];
  return typeof path === "string" && path ? [path] : [];
}

/** Every file an apply_patch-style patch adds, changes, deletes or moves to. */
export const patchPaths = (patch: string) =>
  [
    ...patch.matchAll(
      /^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm,
    ),
  ]
    .map((m) => (m[1] ?? m[2])!.trim())
    .slice(0, 30);
