import type { ComputerThreads } from "../../../shared/computer-threads";
import { startedFamilies } from "../../../shared/started-families";
import type { ListedThread } from "./ComputerThreadRow";

/** A paired computer's thread with a card in Activity, and those its agent started. */
export interface ElsewhereCard {
  computer: ComputerThreads;
  thread: ListedThread;
  started: ElsewhereMember[];
}

/** The list doesn't say when a thread was made, so a family keeps the list's order. */
export type ElsewhereMember = ListedThread & { created: number };

/**
 * The paired computers' threads `shows` takes, latest first, each started one
 * under its lead as on that computer. One whose lead isn't among them stands
 * on its own.
 */
export function elsewhereFamilies(
  computers: readonly ComputerThreads[],
  shows: (computer: ComputerThreads, thread: ListedThread) => boolean,
): ElsewhereCard[] {
  return computers
    .flatMap((computer) => {
      const members = computer.threads
        .filter((thread) => shows(computer, thread))
        .map((thread) => ({ ...thread, created: 0 }));
      const { top, started } = startedFamilies(members);
      return top.map((thread) => ({
        computer,
        thread,
        started: started.get(thread.id) ?? [],
      }));
    })
    .sort((a, b) => b.thread.updated - a.thread.updated);
}
