// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ColabGpuState } from "../../../shared/colab-gpu";
import { api } from "../../lib/api";
import { useColabRuntime, type ColabRuntimeController } from "./useColabRuntime";

const listeners = new Set<(state: ColabGpuState) => void>();

vi.mock("../../lib/api", () => ({
  api: {
    colabGpuState: vi.fn(),
    onColabGpuState: vi.fn((cb: (state: ColabGpuState) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    }),
    colabStartGpu: vi.fn(),
    colabStopGpu: vi.fn(),
    colabReconnectTunnel: vi.fn(),
    colabSetIdleStop: vi.fn(),
  },
}));

const stateMock = vi.mocked(api.colabGpuState);

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let controller: ColabRuntimeController;

function Probe() {
  controller = useColabRuntime();
  return null;
}

const runningState: ColabGpuState = {
  status: "running",
  session: "glm53",
  tier: "2.51",
  context: 131072,
  idleStopMinutes: 30,
  port: 18090,
  modelName: "glm-5.3-flash-uncensored-2.51bpw",
  openCodeModelId: "colab-g4/glm-5.3-flash-uncensored-2.51bpw",
  startedAt: 1000,
  endpoint: "http://127.0.0.1:18090/v1",
  openCodeSynced: true,
  logs: [],
};

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  listeners.clear();
  stateMock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("ignores late initial colabGpuState hydration after a live state push", async () => {
  let resolveInitial!: (state: ColabGpuState) => void;
  stateMock.mockReturnValueOnce(
    new Promise<ColabGpuState>((resolve) => (resolveInitial = resolve)),
  );

  await act(async () => {
    root.render(<Probe />);
  });

  await act(async () => {
    for (const listener of listeners) listener(runningState);
  });
  expect(controller.gpu.status).toBe("running");

  await act(async () => {
    resolveInitial({ status: "idle" });
    await Promise.resolve();
  });
  expect(controller.gpu.status).toBe("running");
});

it("ignores an in-flight hydration from before all subscribers unmounted", async () => {
  let resolveFirst!: (state: ColabGpuState) => void;
  let resolveSecond!: (state: ColabGpuState) => void;
  stateMock
    .mockReturnValueOnce(
      new Promise<ColabGpuState>((resolve) => (resolveFirst = resolve)),
    )
    .mockReturnValueOnce(
      new Promise<ColabGpuState>((resolve) => (resolveSecond = resolve)),
    );

  await act(async () => {
    root.render(<Probe />);
  });
  await act(async () => {
    root.unmount();
  });

  root = createRoot(container);
  await act(async () => {
    root.render(<Probe />);
  });
  await act(async () => {
    resolveSecond(runningState);
    await Promise.resolve();
  });
  expect(controller.gpu.status).toBe("running");

  await act(async () => {
    resolveFirst({ status: "idle" });
    await Promise.resolve();
  });
  expect(controller.gpu.status).toBe("running");
});
