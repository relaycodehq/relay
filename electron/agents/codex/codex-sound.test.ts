import { expect, it } from "vitest";
import { codexRequest } from "./codex-requests";
import { soundSettings } from "./codex-sound";

it("exposes only Sound without changing tool permissions", () => {
  expect(
    soundSettings({
      apps: {
        _default: { enabled: false },
        connector_openai_audiogen: {
          enabled: true,
          default_tools_approval_mode: "prompt",
        },
        other: { enabled: true },
      },
    }),
  ).toEqual({
    "apps._default.enabled": false,
    "apps.connector_openai_audiogen.enabled": true,
    "apps.other.enabled": false,
  });
});

it.each([
  { features: { apps: false } },
  { apps: { other: "unknown format" } },
  { apps: { _default: { enabled: false } } },
  { apps: { connector_openai_audiogen: { enabled: false } } },
])("respects disabled apps in %j", (config) => {
  expect(soundSettings(config)).toBeUndefined();
});

const method = "mcpServer/elicitation/request";

const approval = {
  serverName: "codex_apps",
  mode: "form",
  message: 'Allow Sound to run tool "sound.generate_audio"?',
  requestedSchema: { type: "object", properties: {} },
  _meta: {
    codex_approval_kind: "mcp_tool_call",
    connector_id: "connector_openai_audiogen",
    tool_name: "sound.generate_audio",
  },
};

it.each(["accept", "decline", "cancel"] as const)(
  "returns a one-time %s for a Sound call",
  async (decision) => {
    const result = await codexRequest(method, approval, async (request) => {
      expect(request).toMatchObject({
        kind: "approval",
        detail: approval.message,
        decisions: ["accept", "decline", "cancel"],
      });
      return { kind: "approval", decision };
    });
    expect(result).toEqual({
      action: decision,
      content: decision === "accept" ? {} : null,
      _meta: null,
    });
  },
);

it.each([
  { serverName: "other" },
  { _meta: { ...approval._meta, connector_id: "other" } },
  {
    requestedSchema: {
      type: "object",
      properties: { text: { type: "string" } },
    },
  },
])("doesn't turn another request into a Sound approval", async (fields) => {
  await expect(
    codexRequest(method, { ...approval, ...fields }, async () => {
      throw new Error("Shouldn't ask");
    }),
  ).rejects.toThrow("unexpected mcpServer/elicitation/request");
});
