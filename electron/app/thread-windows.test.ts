import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

vi.mock("electron", () => ({
  app: { show: vi.fn(), quit: vi.fn() },
  screen: {
    getAllDisplays: () => [
      { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
    ],
    getPrimaryDisplay: () => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    }),
  },
}));

vi.mock("./page", () => ({ loadPage: vi.fn(async () => {}) }));
import { ThreadWindows } from "./thread-windows";

class FakeWindow extends EventEmitter {
  vetoClose = false;
  webContents = { send: vi.fn() };
  isDestroyed = () => false;
  getBounds = () => ({ x: 0, y: 0, width: 800, height: 600 });
  isMinimized = () => false;
  show = vi.fn();
  focus = vi.fn();
  showInactive = vi.fn();

  constructor(private unloadKept: () => void) {
    super();
  }

  close = vi.fn(() => {
    if (this.vetoClose) {
      this.unloadKept();
      return;
    }
    this.emit("closed");
  });
}

const thread = { projectId: "p1", chatId: "c1" };

let made: FakeWindow[];
let order: string[];
let returned: Mock<(thread: unknown) => void>;
let threads: ThreadWindows;

beforeEach(() => {
  made = [];
  order = [];
  returned = vi.fn(() => {
    order.push("returned");
  });
  threads = new ThreadWindows({
    make: (_bounds, unloadKept) => {
      const win = new FakeWindow(unloadKept);
      made.push(win);
      return win as never;
    },
    changed: (state) => {
      order.push(`changed:${state.open.map((t) => t.chatId).join(",")}`);
    },
    pageGone: vi.fn(),
    quitCancelled: vi.fn(),
    returned,
  });
});

describe("ThreadWindows.giveBack", () => {
  it("calls returned after the window closes and leaves the open list", () => {
    threads.open(thread);
    order.length = 0;

    threads.giveBack(thread.chatId);

    expect(returned).toHaveBeenCalledOnce();
    expect(returned).toHaveBeenCalledWith(thread);
    expect(order).toEqual(["changed:", "returned"]);
  });

  it("does not call returned when Keep editing vetoes closing, nor on a later manual close", () => {
    threads.open(thread);
    made[0].vetoClose = true;

    threads.giveBack(thread.chatId);

    expect(returned).not.toHaveBeenCalled();
    expect(threads.state().open).toEqual([thread]);

    // Later manual close (not a giveBack) must not reopen in the main window.
    made[0].vetoClose = false;
    made[0].close();

    expect(returned).not.toHaveBeenCalled();
    expect(threads.state().open).toEqual([]);
  });

  it("returns the thread once when giveBack is retried after Keep editing", () => {
    threads.open(thread);
    made[0].vetoClose = true;
    threads.giveBack(thread.chatId);
    expect(returned).not.toHaveBeenCalled();

    made[0].vetoClose = false;
    threads.giveBack(thread.chatId);

    expect(returned).toHaveBeenCalledOnce();
    expect(returned).toHaveBeenCalledWith(thread);
  });
});
