import { useRef } from "react";
import { sameServer } from "../../shared/source-control";
import type { PullRef } from "../../shared/types";
import type { ShellNavigation, Surface } from "./useShellNavigation";

/** What the shell shows: a project's open thread, or while none is, its unsent one. */
export interface ShellSpot {
  projectId?: string;
  chatId: string | null;
  draftId: string;
  surface: Surface;
  pull?: PullRef | null;
}

function samePullRef(
  a: PullRef | null | undefined,
  b: PullRef | null | undefined,
) {
  if (a === undefined || b === undefined) return true;
  if (!a || !b) return a === b;
  return (
    a.number === b.number &&
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.name.toLowerCase() === b.name.toLowerCase() &&
    (!a.server || !b.server || sameServer(a.server, b.server))
  );
}

export function sameSpot(a: ShellSpot, b: ShellSpot) {
  return (
    a.projectId === b.projectId &&
    a.surface === b.surface &&
    a.chatId === b.chatId &&
    (a.chatId !== null ||
      (a.draftId === b.draftId && samePullRef(a.pull, b.pull)))
  );
}

/**
 * Where the shell is right now, for work that finishes later and should
 * only open its result if the user stayed put.
 */
export function useShellSpot(
  nav: Pick<ShellNavigation, "project" | "chatId" | "draftId" | "surface"> &
    Partial<Pick<ShellNavigation, "pull">>,
) {
  const spot: ShellSpot = {
    projectId: nav.project?.id,
    chatId: nav.chatId,
    draftId: nav.draftId,
    surface: nav.surface,
    pull: nav.pull ?? null,
  };
  const now = useRef(spot);
  now.current = spot;
  return () => now.current;
}
