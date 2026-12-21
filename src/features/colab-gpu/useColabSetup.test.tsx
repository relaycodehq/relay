// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ColabSetupState } from "../../../shared/colab-gpu";
import { api } from "../../lib/api";
import { useColabSetup, type ColabSetupController } from "./useColabSetup";

vi.mock("../../lib/api", () => ({
  api: {
    colabSetupStatus: vi.fn(),
    colabInstallCli: vi.fn(),
    colabSignIn: vi.fn(),
    colabSignOut: vi.fn(),
    openExternal: vi.fn(),
  },
}));

const statusMock = vi.mocked(api.colabSetupStatus);

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let controller: ColabSetupController;

function Probe({ expanded }: { expanded: boolean }) {
  controller = useColabSetup(expanded);
  return null;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function render(expanded: boolean) {
  await act(async () => {
    root.render(<Probe expanded={expanded} />);
  });
  await flush();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  statusMock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("does not loop when colabSetupStatus fails, and allows manual refresh and re-expand retries", async () => {
  const failure = new Error("colab CLI unavailable");
  const ready: ColabSetupState = {
    status: "signed-out",
    cliPath: "/usr/local/bin/colab",
    version: "0.2.0",
  };
  statusMock.mockRejectedValueOnce(failure);

  await render(true);
  await flush();

  expect(statusMock).toHaveBeenCalledTimes(1);
  expect(controller.setup).toBeUndefined();
  expect(controller.loading).toBe(false);
  expect(controller.error).toBe(failure);

  statusMock.mockRejectedValueOnce(failure);
  await act(async () => {
    await controller.refresh();
  });
  await flush();

  expect(statusMock).toHaveBeenCalledTimes(2);
  expect(controller.error).toBe(failure);

  await render(false);
  statusMock.mockResolvedValueOnce(ready);
  await render(true);

  expect(statusMock).toHaveBeenCalledTimes(3);
  expect(controller.error).toBeUndefined();
  expect(controller.setup).toEqual(ready);
});

it("does not refetch on re-expand once setup has loaded", async () => {
  const ready: ColabSetupState = {
    status: "signed-out",
    cliPath: "/usr/local/bin/colab",
    version: "0.2.0",
  };
  statusMock.mockResolvedValue(ready);

  await render(true);
  await render(false);
  await render(true);

  expect(statusMock).toHaveBeenCalledTimes(1);
  expect(controller.setup).toEqual(ready);
});
