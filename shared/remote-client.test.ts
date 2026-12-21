import { afterEach, expect, it, vi } from "vitest";
import { slowRemoteCall } from "./remote";
import { RemoteClient } from "./remote-client";
import {
  generateKeyPair,
  serverHandshake,
  toBase64Url,
  type Channel,
} from "./remote-crypto";
import { jsCodec, openFrame, sealFrame } from "./remote-wire";

afterEach(() => {
  vi.useRealTimers();
});

it("waits the slow time for a push, pull request or search a computer forwards, not for reading a file", () => {
  expect(slowRemoteCall("projectCall", ["p", "projectCreatePull", []])).toBe(
    true,
  );
  expect(slowRemoteCall("handoffCall", ["h", "projectGitAction", []])).toBe(
    true,
  );
  expect(slowRemoteCall("computerCall", ["installAgent", []])).toBe(true);
  expect(slowRemoteCall("receiveHandoff", ["h"])).toBe(true);
  expect(slowRemoteCall("handoffCall", ["h", "searchProjectText", []])).toBe(
    true,
  );
  expect(slowRemoteCall("projectCall", ["p", "replaceProjectText", []])).toBe(
    true,
  );
  expect(slowRemoteCall("projectCall", ["p", "projectFiles", []])).toBe(false);
});

/** A computer that refuses every connection at once, counting them. */
function refusing() {
  const dials: number[] = [];
  class Refused {
    binaryType = "";
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: (() => void) | null = null;

    constructor() {
      dials.push(Date.now());
      queueMicrotask(() => this.onerror?.());
    }

    send() {}
    close() {}
  }
  return { dials, WebSocket: Refused as unknown as typeof WebSocket };
}

const credentials = {
  hosts: ["127.0.0.1"],
  port: 1,
  key: Buffer.alloc(32, 7).toString("base64url"),
  name: "box",
  deviceId: "d",
  token: "t",
};

it("backs off up to maxRetryMs while reconnecting keeps failing, and starts over on wake", async () => {
  vi.useFakeTimers();
  const { dials, WebSocket } = refusing();
  const client = new RemoteClient({
    start: credentials,
    WebSocket,
    maxRetryMs: 60_000,
  });
  client.start();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  const gaps = dials.slice(1).map((at, i) => at - dials[i]!);
  expect(gaps.slice(0, 6)).toEqual([1000, 2000, 4000, 8000, 16000, 32000]);
  expect(new Set(gaps.slice(6))).toEqual(new Set([60_000]));

  const before = dials.length;
  client.wake();
  await vi.advanceTimersByTimeAsync(1100);
  expect(dials.length).toBe(before + 2);
  client.close();
});

it("keeps fixedHosts pinned on ready, tick, better-route probes, and reconnects", async () => {
  const key = generateKeyPair();
  const dialed: string[] = [];
  const sockets: FakeSocket[] = [];

  class FakeSocket {
    binaryType = "";
    onopen: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
    private channel?: Channel;

    constructor(public url: string) {
      dialed.push(url);
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }

    send(data: string | Uint8Array) {
      if (!this.channel) {
        const hs = serverHandshake(key, JSON.parse(String(data)));
        this.channel = hs.channel;
        this.onmessage?.({ data: JSON.stringify(hs.hello) });
        return;
      }
      openFrame(this.channel, data, jsCodec);
      this.onmessage?.({
        data: sealFrame(
          this.channel,
          {
            t: "ready",
            name: "box",
            bridge: 1,
            hosts: ["192.168.1.50", "100.64.0.2"],
          },
          false,
          jsCodec,
        ) as string,
      });
    }

    pushTick(hosts: string[]) {
      if (!this.channel) return;
      this.onmessage?.({
        data: sealFrame(
          this.channel,
          { t: "tick", hosts },
          false,
          jsCodec,
        ) as string,
      });
    }

    drop() {
      this.onclose?.();
    }

    close() {}
  }

  vi.useFakeTimers();
  const learned = vi.fn();
  const client = new RemoteClient({
    start: { ...credentials, key: toBase64Url(key.public), port: 54321 },
    fixedHosts: true,
    betterRouteMs: 100,
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    onCredentials: learned,
  });

  client.start();
  await vi.advanceTimersByTimeAsync(10);
  expect(client.status).toBe("online");
  expect(learned).not.toHaveBeenCalled();

  sockets[0]!.pushTick(["192.168.1.99", "100.64.0.9"]);
  await vi.advanceTimersByTimeAsync(500);
  expect(learned).not.toHaveBeenCalled();
  expect(dialed).toEqual(["ws://127.0.0.1:54321/"]);

  sockets[0]!.drop();
  await vi.advanceTimersByTimeAsync(1500);
  expect(client.status).toBe("online");
  expect(dialed).toEqual(["ws://127.0.0.1:54321/", "ws://127.0.0.1:54321/"]);
  client.close();
});
