import { plainText } from "../../lib/plain-text";
import { useState } from "react";
import { X } from "lucide-react";
import type {
  SwarmPost,
  SwarmSnapshot,
  SwarmWorker,
} from "../../../shared/swarm";
import { clock } from "./range";
import { WorkerIcon } from "./Timeline";

function Reply({ post }: { post: SwarmPost }) {
  const preview = plainText(post.text, 115) || "Read message";
  if (preview === post.text) return <span>{post.text}</span>;
  return (
    <details>
      <summary>
        <span>{preview}</span>
        <span>Show less</span>
      </summary>
      <p>{post.text}</p>
    </details>
  );
}

function Activity({
  worker,
  close,
  index,
  posts,
}: {
  worker: SwarmWorker;
  close: () => void;
  index: number;
  posts: SwarmPost[];
}) {
  const last = posts.find((p) => p.agent === worker.name);
  return (
    <div className="swarm-board">
      <div className="swarm-board-title">
        <WorkerIcon index={index} />
        <strong>{worker.name}</strong>
        <span>{worker.state}</span>
        <button type="button" aria-label="Back to messages" onClick={close}>
          <X />
        </button>
      </div>
      <div className="swarm-model">
        {[
          worker.model,
          worker.workspace === "inherit"
            ? "Shared workspace"
            : worker.workspace,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {worker.steps.map((step, i) => (
        <div className="swarm-step" key={i}>
          <span>{step.label}</span>
          <time>{clock(step.time)}</time>
        </div>
      ))}
      {!worker.steps.length && <p>No tool calls recorded</p>}
      {last && (
        <div className="swarm-report">
          <Reply post={last} />
        </div>
      )}
    </div>
  );
}

interface BoardProps {
  snapshot: SwarmSnapshot;
  selected?: string;
  select: (name?: string) => void;
}

export function Board({ snapshot, selected, select }: BoardProps) {
  const [expanded, expand] = useState(false);
  const { workers, posts } = snapshot;
  const index = workers.findIndex((w) => w.name === selected);
  if (index >= 0)
    return (
      <Activity
        worker={workers[index]}
        index={index}
        posts={posts}
        close={() => select()}
      />
    );
  if (!posts.length) return null;
  const replies = expanded ? posts : posts.slice(0, 3);
  return (
    <div className="swarm-board">
      <div className="swarm-board-title">
        <strong>Worker replies</strong>
        {posts.length > 3 && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            {expanded ? "Show latest 3" : "Latest " + posts.length}
          </button>
        )}
      </div>
      {replies.map((post) => {
        const author = workers.findIndex((w) => w.name === post.agent);
        return (
          <div className="swarm-post" key={post.seq}>
            <button
              type="button"
              disabled={author < 0}
              onClick={() => select(post.agent)}
            >
              {author >= 0 && <WorkerIcon index={author} />}
              {post.agent}
            </button>
            <div>
              <Reply post={post} />
            </div>
            <time>
              #{post.seq} · {post.time}
            </time>
          </div>
        );
      })}
    </div>
  );
}
