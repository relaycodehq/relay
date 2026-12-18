import { Fragment, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import type { ComputerThreads } from "../../../shared/computer-threads";
import type { FamilyFolds } from "../../../shared/family-folds";
import type { ChatTriage } from "../../../shared/projects";
import { familySettled } from "../../../shared/started-families";
import { api } from "../../lib/api";
import { useNow } from "../../lib/useNow";
import { ErrorBox } from "../../ui/ui";
import { ComputerThreadCard } from "../computer-threads/ComputerThreadCard";
import {
  needsYou,
  type ListedThread,
} from "../computer-threads/ComputerThreadRow";
import { elsewhereFamilies } from "../computer-threads/elsewhere-families";
import { useComputerThreads } from "../computer-threads/useComputerThreads";
import { useOpenComputerThread } from "../computer-threads/useOpenComputerThread";
import { useOpenThreadId } from "../thread/arrival";
import { FamilyLine } from "./FamilyLine";
import { InboxZero } from "./InboxZero";
import { SnoozeMenu } from "./SnoozeMenu";
import { passesThere, useThreadFilter } from "./useThreadFilter";

/**
 * In its Activity there, not settled or snoozed, and not a thread of yours
 * here yet: once it is, it has a card of its own above.
 */
const goingOn = (t: ListedThread) =>
  t.section === "active" && (!t.here || !!t.here.peek);

/**
 * The end of Activity: what's going on in the paired computers' own
 * threads, and with nothing going on anywhere, inbox zero.
 */
export function ActivityEnd({
  quietHere,
  folds,
  onFold,
}: {
  quietHere: boolean;
  /** The families of started threads the user opened or folded, by lead. */
  folds: FamilyFolds;
  onFold: (leadId: string, open: boolean) => void;
}) {
  const { filter } = useThreadFilter();
  const listing = useComputerThreads(true);
  const openChatId = useOpenThreadId();
  const { open, opening, error } = useOpenComputerThread();
  const triage = useComputerTriage();
  const going = elsewhereFamilies(
    listing.data ?? [],
    (computer, t) => goingOn(t) && passesThere(filter, computer.id, t),
  );
  if (!going.length) return quietHere ? <InboxZero /> : null;
  const card = (
    computer: ComputerThreads,
    thread: ListedThread,
    place: { family?: ReactNode; familyAsks?: boolean; compact?: boolean },
  ) => (
    <ComputerThreadCard
      key={`${computer.id}:${thread.id}`}
      {...place}
      thread={thread}
      project={projectName(computer, thread)}
      computer={computer.name}
      selected={!!openChatId && thread.here?.chatId === openChatId}
      opening={opening === thread.id}
      actions={
        // A started thread waiting on you has none to offer.
        !(place.compact && needsYou(thread)) && (
          <TriageButtons
            thread={thread}
            compact={place.compact}
            onTriage={(t) => triage.run(computer.id, thread.id, t)}
          />
        )
      }
      onOpen={() => open(computer.id, thread.id)}
    />
  );
  return (
    <div className="sb-cards elsewhere">
      {going.map(({ computer, thread, started }) => {
        if (!started.length) return card(computer, thread, {});
        // Which are read isn't said, so a family folds once none is at work.
        const shown = folds[thread.id] ?? !familySettled(started, () => false);
        const onToggle = () => onFold(thread.id, shown);
        return (
          <Fragment key={`${computer.id}:${thread.id}`}>
            {card(computer, thread, {
              family: (
                <FamilyLine
                  family={{ started, open: shown, onFold: onToggle }}
                />
              ),
              familyAsks: started.some(needsYou),
            })}
            {shown && (
              <div className="sb-started">
                {started.map((t) => card(computer, t, { compact: true }))}
              </div>
            )}
          </Fragment>
        );
      })}
      {!!(error || triage.error) && <ErrorBox error={error ?? triage.error} />}
    </div>
  );
}

const projectName = (computer: ComputerThreads, thread: ListedThread) =>
  computer.projects.find((p) => p.id === thread.projectId)?.name ?? "";

/** Snooze, and Settle unless it waits on you: as the cards of threads here have them. */
function TriageButtons({
  thread,
  compact = false,
  onTriage,
}: {
  thread: ListedThread;
  /** On a started thread's card under its lead: just Settle's icon. */
  compact?: boolean;
  onTriage: (triage: ChatTriage) => void;
}) {
  const now = useNow(30_000);
  return (
    <>
      {!compact && (
        <SnoozeMenu
          now={now}
          onSnooze={(until) => onTriage({ kind: "snooze", until })}
        />
      )}
      {!needsYou(thread) && (
        <button
          className={`sb-card-action ${compact ? "icon" : ""}`}
          aria-label={compact ? `Settle ${thread.title}` : undefined}
          title={`${thread.running ? "Settle when done" : "Settle"} — hide until something new happens`}
          onClick={(e) => {
            e.stopPropagation();
            onTriage({
              kind: thread.running ? "settle-when-done" : "settle",
            });
          }}
        >
          <Check size={13} />
          {!compact && "Settle"}
        </button>
      )}
    </>
  );
}

/** Settles or snoozes the thread on its computer, then lists them again. */
function useComputerTriage() {
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>();
  const run = (computerId: string, threadId: string, triage: ChatTriage) => {
    setError(undefined);
    api
      .triageComputerThread(computerId, threadId, triage)
      .then(() => qc.invalidateQueries({ queryKey: ["computer-threads"] }))
      .catch(setError);
  };
  return { run, error };
}
