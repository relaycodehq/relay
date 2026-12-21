import { createConnection } from "node:net";
import { afterEach, expect, test } from "vitest";
import {
  relayToken,
  serveRelayTools,
  SIDE_PATH,
  STARTED_PATH,
  toolText,
  verifyRelayToken,
} from ".";
import { relayToolList } from "./listed-tools";
import { BODY_LIMIT } from "./server";
import { RENDER_MAX_CHARS, RENDER_MAX_PAGES } from "../../shared/html-render";

const secret = "a".repeat(64);
let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

async function serve(call: Parameters<typeof serveRelayTools>[1]["call"]) {
  const serving = serveRelayTools(0, {
    verify: (token) => verifyRelayToken(secret, token),
    call,
  });
  await serving.ready;
  close = serving.close;
  const { port } = serving.server.address() as { port: number };
  return `http://127.0.0.1:${port}/mcp`;
}

const post = (
  url: string,
  body: unknown,
  token = relayToken(secret, "chat-1"),
) =>
  fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

test("a token names its thread only with the secret that signed it", () => {
  const token = relayToken(secret, "chat-1");
  expect(verifyRelayToken(secret, token)).toEqual({
    chatId: "chat-1",
    side: false,
  });
  expect(
    verifyRelayToken(secret, relayToken(secret, "chat-1", "side")),
  ).toEqual({ chatId: "chat-1", side: true });
  expect(verifyRelayToken("b".repeat(64), token)).toBeUndefined();
  expect(
    verifyRelayToken(secret, token.replace("chat-1", "chat-2")),
  ).toBeUndefined();
});

test("speaks enough MCP for a client to list and call the tools as its thread", async () => {
  const calls: unknown[] = [];
  const url = await serve(async (chatId, name, args) => {
    calls.push({ chatId, name, args });
    return toolText("ok");
  });
  const init = await post(url, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "t", version: "1" },
    },
  });
  expect((await init.json()).result).toMatchObject({
    protocolVersion: "2025-06-18",
    capabilities: { tools: {} },
  });
  const note = await post(url, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  expect(note.status).toBe(202);
  const list = await (
    await post(url, { jsonrpc: "2.0", id: 2, method: "tools/list" })
  ).json();
  expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
    "start_threads",
    "list_threads",
    "find_threads",
    "read_thread",
    "send_to_thread",
    "wait_for_threads",
    "stop_thread",
    "hand_off_thread",
    "settle_thread",
    "settle_this_thread",
    "wake_this_thread",
    "usage_limits",
    "list_agents",
    "list_notes",
    "add_note",
    "tick_note",
    "move_to_worktree",
    "deep_review",
    "list_review_setups",
    "list_schedules",
    "add_schedule",
    "update_schedule",
    "pause_schedule",
    "remove_schedule",
    "run_schedule",
    "list_projects",
    "move_to_project",
    "add_project",
    "open_preview",
    "screenshot",
    "console_errors",
    "show_html",
    "ask_html",
    "preview_html",
    "request_secret",
    "report_relay_problem",
  ]);
  expect(list.result.tools[0].inputSchema.properties.threads.type).toBe(
    "array",
  );
  const called = await (
    await post(url, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_threads", arguments: {} },
    })
  ).json();
  expect(called.result).toEqual(toolText("ok"));
  expect(calls).toEqual([{ chatId: "chat-1", name: "list_threads", args: {} }]);
});

test("offers the report prompt with the user's words in it", async () => {
  const url = await serve(async () => toolText("never"));
  const list = await (
    await post(url, { jsonrpc: "2.0", id: 1, method: "prompts/list" })
  ).json();
  expect(list.result.prompts.map((p: { name: string }) => p.name)).toEqual([
    "report_relay_problem",
  ]);
  const got = await (
    await post(url, {
      jsonrpc: "2.0",
      id: 2,
      method: "prompts/get",
      params: {
        name: "report_relay_problem",
        arguments: { what: "the diff pane went blank" },
      },
    })
  ).json();
  expect(got.result.messages[0].content.text).toContain(
    "In my words: the diff pane went blank",
  );
  const missing = await (
    await post(url, {
      jsonrpc: "2.0",
      id: 3,
      method: "prompts/get",
      params: { name: "nope" },
    })
  ).json();
  expect(missing.error.code).toBe(-32602);
});

test("turns away a caller without a thread's token", async () => {
  const url = await serve(async () => toolText("never"));
  expect(
    (await post(url, { jsonrpc: "2.0", id: 1, method: "tools/list" }, ""))
      .status,
  ).toBe(401);
  expect(
    (
      await post(
        url,
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        "chat-1.forged",
      )
    ).status,
  ).toBe(401);
});

test("a started thread's path lists and answers only the tools that drive no other thread", async () => {
  const calls: string[] = [];
  const url = await serve(async (_chat, name) => {
    calls.push(name);
    return toolText("ok");
  });
  const started = url.replace(/\/mcp$/, STARTED_PATH);
  const list = await (
    await post(started, { jsonrpc: "2.0", id: 1, method: "tools/list" })
  ).json();
  expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
    "find_threads",
    "read_thread",
    "message_lead",
    "settle_this_thread",
    "wake_this_thread",
    "usage_limits",
    "list_notes",
    "add_note",
    "tick_note",
    "move_to_worktree",
    "list_projects",
    "open_preview",
    "screenshot",
    "console_errors",
    "show_html",
    "ask_html",
    "preview_html",
    "request_secret",
    "report_relay_problem",
  ]);
  const refused = await (
    await post(started, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "start_threads", arguments: {} },
    })
  ).json();
  expect(refused.error.code).toBe(-32602);
  expect(calls).toEqual([]);
});

test("a thread nothing started isn't offered message_lead, nor can call it", async () => {
  const calls: string[] = [];
  const url = await serve(async (_chat, name) => {
    calls.push(name);
    return toolText("ok");
  });
  const list = await (
    await post(url, { jsonrpc: "2.0", id: 1, method: "tools/list" })
  ).json();
  const names = list.result.tools.map((t: { name: string }) => t.name);
  expect(names).toContain("start_threads");
  expect(names).not.toContain("message_lead");
  const refused = await (
    await post(url, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "message_lead", arguments: { message: "hi" } },
    })
  ).json();
  expect(refused.error.code).toBe(-32602);
  expect(calls).toEqual([]);
});

test("pages=off leaves out the page tools and refuses their calls", async () => {
  const calls: string[] = [];
  const url = await serve(async (_chat, name) => {
    calls.push(name);
    return toolText("ok");
  });
  for (const path of [url, url.replace(/\/mcp$/, STARTED_PATH)]) {
    const list = await (
      await post(`${path}?pages=off`, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
      })
    ).json();
    const names = list.result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("read_thread");
    expect(names).not.toContain("show_html");
    expect(names).not.toContain("preview_html");
  }
  const refused = await (
    await post(`${url}?pages=off`, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "show_html",
        arguments: { title: "x", html: "<p>x</p>" },
      },
    })
  ).json();
  expect(refused.error.code).toBe(-32602);
  expect(calls).toEqual([]);
});

test("dev=on adds restart_relay, and never for a started thread", async () => {
  const url = await serve(async () => toolText("ok"));
  const names = async (path: string) =>
    (
      await (
        await post(path, { jsonrpc: "2.0", id: 1, method: "tools/list" })
      ).json()
    ).result.tools.map((t: { name: string }) => t.name);
  expect(await names(url)).not.toContain("restart_relay");
  expect(await names(`${url}?dev=on`)).toContain("restart_relay");
  expect(await names(`${url}?pages=off&dev=on`)).toContain("restart_relay");
  expect(
    await names(`${url.replace(/\/mcp$/, STARTED_PATH)}?dev=on`),
  ).not.toContain("restart_relay");
});

test("advisor=on adds ask_advisor, for started threads too", async () => {
  const url = await serve(async () => toolText("ok"));
  const names = async (path: string) =>
    (
      await (
        await post(path, { jsonrpc: "2.0", id: 1, method: "tools/list" })
      ).json()
    ).result.tools.map((t: { name: string }) => t.name);
  expect(await names(url)).not.toContain("ask_advisor");
  expect(await names(`${url}?advisor=on`)).toContain("ask_advisor");
  expect(
    await names(`${url.replace(/\/mcp$/, STARTED_PATH)}?advisor=on`),
  ).toContain("ask_advisor");
});

test("a side conversation gets the tools that read, and message_main, which only it gets", async () => {
  const url = await serve(async () => toolText("ok"));
  const names = async (path: string) =>
    (
      await (
        await post(path, { jsonrpc: "2.0", id: 1, method: "tools/list" })
      ).json()
    ).result.tools.map((t: { name: string }) => t.name);
  const side = await names(url.replace(/\/mcp$/, SIDE_PATH));
  expect(side).toEqual(expect.arrayContaining(["message_main", "read_thread"]));
  for (const acting of ["send_to_thread", "move_to_worktree", "show_html"])
    expect(side).not.toContain(acting);
  expect(await names(url)).not.toContain("message_main");
  expect(await names(url.replace(/\/mcp$/, STARTED_PATH))).not.toContain(
    "message_main",
  );
});

test("a side conversation's token reaches only its tools, whatever path it posts to", async () => {
  const calls: string[] = [];
  const url = await serve(async (_chat, name) => {
    calls.push(name);
    return toolText("ok");
  });
  const sideToken = relayToken(secret, "chat-1", "side");
  const listed = await (
    await post(url, { jsonrpc: "2.0", id: 1, method: "tools/list" }, sideToken)
  ).json();
  const names = listed.result.tools.map((t: { name: string }) => t.name);
  expect(names).toContain("message_main");
  expect(names).not.toContain("start_threads");
  const refused = await (
    await post(
      url,
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "send_to_thread", arguments: {} },
      },
      sideToken,
    )
  ).json();
  expect(refused.error.code).toBe(-32602);
  expect(calls).toEqual([]);
});

test("the import tools are listed only to a thread opened for an import", async () => {
  const calls: string[] = [];
  const url = await serve(async (_chat, name) => {
    calls.push(name);
    return toolText("ok");
  });
  const names = async (path: string) =>
    (
      await (
        await post(path, { jsonrpc: "2.0", id: 1, method: "tools/list" })
      ).json()
    ).result.tools.map((t: { name: string }) => t.name);
  for (const tool of ["import_sources", "offer_import"]) {
    expect(await names(url)).not.toContain(tool);
    expect(await names(`${url}?import=on`)).toContain(tool);
    expect(
      await names(`${url.replace(/\/mcp$/, STARTED_PATH)}?import=on`),
    ).not.toContain(tool);
  }
  const refused = await (
    await post(url, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "import_sources", arguments: {} },
    })
  ).json();
  expect(refused.error.code).toBe(-32602);
  expect(calls).toEqual([]);
});

test("a failing call comes back as a tool error, not a dead request", async () => {
  const url = await serve(async () => {
    throw new Error("That isn't a thread you started.");
  });
  const body = await (
    await post(url, {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "stop_thread", arguments: { id: "x" } },
    })
  ).json();
  expect(body.result).toEqual(
    toolText("That isn't a thread you started.", true),
  );
});

test("takes show_html at its page cap, and says so when a body is over the limit", async () => {
  const calls: unknown[] = [];
  const url = await serve(async (_chat, _name, args) => {
    calls.push(args);
    return toolText("ok");
  });
  // Lines with quotes, which JSON escaping lengthens, up to the page cap.
  const line = '<div class="row" data-x="1">Příliš žluťoučký kůň</div>\n';
  const html = line.repeat(Math.floor(RENDER_MAX_CHARS / line.length));
  const variants = Array.from({ length: RENDER_MAX_PAGES }, (_, i) => ({
    label: `v${i}`,
    html,
  }));
  const call = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "show_html", arguments: { title: "t", variants } },
  };
  expect((await (await post(url, call)).json()).result).toEqual(toolText("ok"));
  expect(calls).toHaveLength(1);

  const over = await post(url, {
    ...call,
    params: {
      ...call.params,
      arguments: { title: "x".repeat(BODY_LIMIT), variants },
    },
  });
  expect(over.status).toBe(413);
  expect((await over.json()).error.message).toMatch(/over \d+ MB/);
  expect(calls).toHaveLength(1);
});

test("a caller that hangs up stops its call", async () => {
  let started!: () => void;
  const ready = new Promise<void>((resolve) => (started = resolve));
  let aborted!: () => void;
  const stopped = new Promise<void>((resolve) => (aborted = resolve));
  const url = await serve(
    (_chat, _name, _args, signal) =>
      new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          aborted();
          resolve(toolText("Cancelled.", true));
        });
        started();
      }),
  );
  const hangUp = new AbortController();
  const request = fetch(url, {
    method: "POST",
    signal: hangUp.signal,
    headers: { authorization: `Bearer ${relayToken(secret, "chat-1")}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "wait_for_threads", arguments: {} },
    }),
  }).catch(() => undefined);
  await ready;
  hangUp.abort();
  await request;
  await stopped;
});

// Claude Code keeps MCP tools behind its tool search, and an agent that
// never loads request_secret asks for the secret in chat instead.
test("lists only request_secret as loaded up front", async () => {
  const url = await serve(async () => toolText("never"));
  const list = await (
    await post(url, { jsonrpc: "2.0", id: 1, method: "tools/list" })
  ).json();
  const upFront = list.result.tools.filter(
    (t: { _meta?: Record<string, unknown> }) =>
      t._meta?.["anthropic/alwaysLoad"],
  );
  expect(upFront.map((t: { name: string }) => t.name)).toEqual([
    "request_secret",
  ]);
});

test("lists no empty choice: Gemini refuses every turn that has one among its tools", () => {
  const withEmptyChoice = relayToolList
    .filter((tool) =>
      /"enum":\[[^\]]*""/.test(JSON.stringify(tool.inputSchema)),
    )
    .map((tool) => tool.name);
  expect(withEmptyChoice).toEqual([]);
});

test("returns 400 without an unhandled rejection on malformed absolute-form URLs", async () => {
  const url = await serve(async () => toolText("never"));
  const port = Number(new URL(url).port);
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown) => rejections.push(reason);
  process.on("unhandledRejection", onRejection);
  try {
    const raw = await new Promise<string>((resolve, reject) => {
      let response = "";
      const socket = createConnection({ host: "127.0.0.1", port }, () => {
        socket.write(
          "POST http://127.0.0.1:99999/mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        );
      });
      socket.on("data", (chunk) => (response += chunk.toString("utf8")));
      socket.on("end", () => resolve(response));
      socket.on("error", reject);
    });
    expect(raw).toMatch(/^HTTP\/1\.1 400 /);
    const body = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    expect(body.error.code).toBe(-32600);
    expect(rejections).toEqual([]);
  } finally {
    process.off("unhandledRejection", onRejection);
  }
});
