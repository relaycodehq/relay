import { z } from "zod";
import type { AskAgentRequest } from "../../../shared/agent-modes";
import { parseCodexRequest } from "./codex-schemas";

const sound = "connector_openai_audiogen";

const appSettings = z.object({
  features: z.object({ apps: z.boolean().nullish() }).nullish(),
  apps: z
    .record(z.string(), z.object({ enabled: z.boolean().nullish() }).nullish())
    .nullish(),
});

/** Sound's plugin supplies the skill, but Codex Apps supplies the tools. */
export function soundSettings(config: unknown) {
  const parsed = appSettings.safeParse(config);
  if (!parsed.success || parsed.data.features?.apps === false) return;
  const { apps } = parsed.data;
  const enabled = apps?.[sound]?.enabled ?? apps?._default?.enabled ?? true;
  if (!enabled) return;

  // Explicit entries override the default. Change only enablement, leaving
  // Codex's per-tool permissions and approval settings intact.
  const overrides: Record<string, boolean> = { "apps._default.enabled": false };
  for (const id of Object.keys(apps ?? {}))
    overrides[`apps.${id}.enabled`] = false;
  overrides[`apps.${sound}.enabled`] = true;
  return overrides;
}

const soundApproval = z.object({
  serverName: z.literal("codex_apps"),
  mode: z.literal("form"),
  message: z.string().min(1),
  requestedSchema: z.object({
    type: z.literal("object"),
    properties: z.strictObject({}),
    required: z.array(z.string()).max(0).optional(),
  }),
  _meta: z.object({
    codex_approval_kind: z.literal("mcp_tool_call"),
    connector_id: z.literal(sound),
    tool_name: z.string().startsWith("sound."),
  }),
});

/** An empty MCP form asks for one decision. Never accept forms that need input. */
export async function confirmSoundCall(raw: unknown, ask: AskAgentRequest) {
  const request = parseCodexRequest(
    "mcpServer/elicitation/request",
    soundApproval,
    raw,
  );
  const response = await ask({
    kind: "approval",
    title: "Allow Sound to run?",
    detail: request.message,
    decisions: ["accept", "decline", "cancel"],
  });
  if (response.kind !== "approval" || response.decision === "acceptForSession")
    throw new Error("Invalid Sound approval response.");
  const action = response.decision;
  return { action, content: action === "accept" ? {} : null, _meta: null };
}
