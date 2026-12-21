import { useEffect, useRef, useState } from "react";
import type { ChatSummary } from "../../../shared/projects";
import { modifierCode } from "../../../shared/shortcuts";
import { mac } from "../../lib/mod-key";
import { keyboardPopups } from "../../lib/popup-keyboard";
import { digitOf, holdsModifiersOf, useShortcut } from "../../lib/shortcuts";
import type { ThreadActions } from "./useThreadActions";
import { noteUsed } from "../../lib/used";

const CMD_HINT_DELAY_MS = 500;
/** How long a jump asked for from a thread's window waits for the cards. */
const ASKED_JUMP_TTL_MS = 10_000;

/**
 * Whether a dialog is open, which keeps the digit keys for itself. Settings
 * is a page, not a dialog: a jump leaves it.
 */
const dialogOpen = () => keyboardPopups(false).length > 0;

let askedJump: { index: number; at: number } | undefined;
const askedListeners = new Set<() => void>();

/**
 * `jump-thread` pressed in a thread's own window: opens Activity's
 * `index`th card here, once the cards are in if this window just opened.
 */
export function askJump(index: number) {
  askedJump = { index, at: Date.now() };
  askedListeners.forEach((listener) => listener());
}

/**
 * The `settle` shortcut on the open thread, `next-thread` and `prev-thread`
 * through Activity's cards (see useThreadSteps), and `jump-thread`'s digits
 * onto its first nine cards while `jumping`. Returns whether their hints
 * show: holding ⌘ on its own for a beat on the activity view shows ⌘1–⌘9 on
 * the first nine cards (or whichever modifiers open them). ⌘ used as part of
 * another shortcut or a ⌘-click never shows them.
 */
export function useActivityKeys({
  active,
  cards,
  threads,
  loaded,
  chatId,
  jumping,
  actions: { settle },
}: {
  /** Every open thread, started ones included, for `settle`. */
  active: ChatSummary[];
  /** Opens the numbered cards, in order, for `jump-thread`. */
  cards: (() => void)[];
  /** Activity's thread cards in order, for `next-thread` and `prev-thread`. */
  threads: { id: string; open: () => void }[];
  /** Every project's list has answered, so `cards` won't fill in further. */
  loaded: boolean;
  /** The open thread. */
  chatId: string | undefined;
  jumping: boolean;
  actions: Pick<ThreadActions, "settle">;
}) {
  const [held, setHeld] = useState(false);
  const jumpTo = useRef<(index: number) => boolean>(() => false);
  useThreadSteps(active, threads, chatId, settle);
  useEffect(() => {
    let reveal: number | undefined;
    const cancel = () => {
      clearTimeout(reveal);
      reveal = undefined;
    };
    const release = () => {
      cancel();
      setHeld(false);
    };
    const down = (e: KeyboardEvent) => {
      // Ctrl keys typed in a terminal belong to its shell.
      if (
        !mac &&
        e.ctrlKey &&
        (e.target as Element | null)?.closest?.(".xterm")
      )
        return release();
      if (!holdsModifiersOf("jump-thread", e)) release();
      else if (!modifierCode.test(e.code)) cancel();
      else if (reveal === undefined)
        reveal = window.setTimeout(() => setHeld(true), CMD_HINT_DELAY_MS);
      const digit = digitOf("jump-thread", e);
      if (digit && !dialogOpen() && jumpTo.current(digit - 1)) {
        e.preventDefault();
        noteUsed("shortcut:jump-thread");
      }
    };
    const up = (e: KeyboardEvent) => {
      if (!holdsModifiersOf("jump-thread", e)) release();
    };
    const click = (e: PointerEvent) => {
      if (holdsModifiersOf("jump-thread", e)) cancel();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("pointerdown", click);
    window.addEventListener("blur", release);
    return () => {
      cancel();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("pointerdown", click);
      window.removeEventListener("blur", release);
    };
  }, []);
  jumpTo.current = (index) => {
    const open = cards[index];
    if (!jumping || !open) return false;
    open();
    return true;
  };
  const takeAsked = useRef(() => {});
  takeAsked.current = () => {
    if (!askedJump) return;
    if (Date.now() - askedJump.at > ASKED_JUMP_TTL_MS) askedJump = undefined;
    // Lists answer one project at a time; a card counted early may be another.
    else if (loaded) {
      jumpTo.current(askedJump.index);
      askedJump = undefined;
    }
  };
  useEffect(() => {
    const take = () => takeAsked.current();
    askedListeners.add(take);
    return () => void askedListeners.delete(take);
  }, []);
  useEffect(() => takeAsked.current(), [cards.length, loaded]);
  return held;
}

/** Top-most ancestor of `chatId` in `active`, matching `startedFamilies`. */
function familyLeadId(active: ChatSummary[], chatId: string | undefined) {
  if (!chatId) return undefined;
  const listed = new Map(active.map((c) => [c.id, c]));
  const passed = new Set([chatId]);
  let lead: string | undefined;
  let next = listed.get(chatId)?.startedBy?.chatId;
  while (next && !passed.has(next)) {
    lead = next;
    passed.add(next);
    next = listed.get(next)?.startedBy?.chatId;
  }
  return lead;
}

/** `settle` on the open thread, and `next-thread` and `prev-thread` through Activity's cards. */
function useThreadSteps(
  active: ChatSummary[],
  threads: { id: string; open: () => void }[],
  chatId: string | undefined,
  settle: ThreadActions["settle"],
) {
  useShortcut("settle", true, () => {
    const c = active.find((a) => a.id === chatId);
    if (c && !c.waiting) settle(c);
  });
  const step = (by: 1 | -1) => {
    // A started thread (or second opinion on one) steps on from its lead's card.
    const lead = familyLeadId(active, chatId);
    const at = threads.findIndex((t) => t.id === chatId || t.id === lead);
    threads.at(at < 0 ? (by > 0 ? 0 : -1) : (at + by) % threads.length)?.open();
  };
  useShortcut("next-thread", threads.length > 0, () => step(1), {
    repeat: true,
  });
  useShortcut("prev-thread", threads.length > 0, () => step(-1), {
    repeat: true,
  });
}
