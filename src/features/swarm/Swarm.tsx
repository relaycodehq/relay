import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ChevronRight, ChevronDown } from "lucide-react";
import type { ChatMessage } from "../../../shared/projects";
import type { SwarmSnapshot } from "../../../shared/swarm";
import { api } from "../../lib/api";
import { usePoll } from "../../lib/poll";
import { Board } from "./Board";
import { Timeline } from "./Timeline";
import "./swarm.css";

export function hasSwarmCall(message: ChatMessage) {
  if (message.role !== "assistant" || message.provider !== "antigravity")
    return false;
  return message.trace?.some(
    (event) =>
      event.kind === "activity" &&
      /^Run (swarm|swarm_wait|post_message|read_board)$/.test(
        event.activity.label,
      ),
  );
}

export function Swarm({
  chatId,
  turn,
  running,
}: {
  chatId: string;
  turn: ChatMessage;
  running: boolean;
}) {
  const poll = usePoll();
  const [open, setOpen] = useState(true);
  const [selected, select] = useState<string>();
  const query = useQuery({
    queryKey: ["swarm", chatId, turn.id],
    queryFn: () => api.projectChatSwarm(chatId, turn.parentId ?? undefined),
    refetchInterval: ({ state }) => {
      if (running || state.data?.workers.some((w) => w.state === "running"))
        return poll(5000);
      if (state.data?.workers.some((w) => w.state === "sleeping"))
        return poll(30000);
      return false;
    },
  });
  const { refetch } = query;
  useEffect(() => {
    void refetch({ cancelRefetch: false });
  }, [running, refetch]);
  if (!query.data) return null;
  return (
    <section className="swarm">
      <button
        className="swarm-head"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? <ChevronDown /> : <ChevronRight />}
        <strong>Swarm</strong>
        <span>{summary(query.data)}</span>
        {query.isError && <span>Updates unavailable</span>}
      </button>
      {open && (
        <>
          <Timeline
            workers={query.data.workers}
            selected={selected}
            select={select}
          />
          <Board snapshot={query.data} selected={selected} select={select} />
        </>
      )}
    </section>
  );
}

function summary({ workers }: SwarmSnapshot) {
  const counts = new Map<string, number>();
  for (const worker of workers)
    counts.set(worker.state, (counts.get(worker.state) ?? 0) + 1);
  return [...counts].map(([state, count]) => count + " " + state).join(" · ");
}
