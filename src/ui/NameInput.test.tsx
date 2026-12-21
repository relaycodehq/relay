// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { NameInput } from "./NameInput";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

function setInputValue(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("ignores IME composition Enter and submits on a real Enter", async () => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <NameInput
        label="Project name"
        initial="Old"
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    ),
  );

  const input = host.querySelector("input")!;
  await act(async () => setInputValue(input, "nihon"));
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(onSubmit).not.toHaveBeenCalled();

  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  expect(onSubmit).toHaveBeenCalledWith("nihon");
});

it("stops Escape from reaching outer handlers when cancelling", async () => {
  const onCancel = vi.fn();
  const parentKeyDown = vi.fn();
  const windowEscape = vi.fn();
  const onWindowKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") windowEscape();
  };
  window.addEventListener("keydown", onWindowKeyDown);
  try {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root!.render(
        <div onKeyDown={parentKeyDown}>
          <NameInput
            label="Group name"
            initial="Old"
            onSubmit={vi.fn()}
            onCancel={onCancel}
          />
        </div>,
      ),
    );

    const input = host.querySelector("input")!;
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(parentKeyDown).not.toHaveBeenCalled();
    expect(windowEscape).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener("keydown", onWindowKeyDown);
  }
});
