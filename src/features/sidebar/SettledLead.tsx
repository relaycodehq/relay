import { ContextMenu } from "@base-ui/react/context-menu";
import { RotateCcw } from "lucide-react";
import type { ChatSummary } from "../../../shared/projects";
import { rowKeys } from "../../ui/ui";
import { ProjectBadge } from "../projects/ProjectBadge";
import { ThreadRowMenu, ThreadTitle, type SidebarRows } from "./SidebarThread";

/**
 * A settled lead whose threads still show: one muted line above them, so
 * they keep their place. It goes once they're settled too.
 */
export function SettledLead({
  chat: c,
  rows,
}: {
  chat: ChatSummary;
  rows: SidebarRows;
}) {
  const { chatId, projects, actions } = rows;
  const p = projects.get(c.projectId);
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        role="button"
        tabIndex={0}
        className={`sb-compact ${chatId === c.id ? "selected" : ""}`}
        onClick={() => actions.open(c)}
        onKeyDown={rowKeys(() => actions.open(c))}
      >
        <ProjectBadge project={p} />
        <ThreadTitle
          className="sb-compact-title"
          title={c.title}
          regenerating={actions.regenerating.has(c.id)}
        />
        <small>Settled</small>
        <button
          className="sb-card-action icon"
          title="Move back to activity"
          aria-label={`Unsettle ${c.title}`}
          onClick={(e) => {
            e.stopPropagation();
            void actions.triage(c, { kind: "unsettle" });
          }}
        >
          <RotateCcw size={13} />
        </button>
      </ContextMenu.Trigger>
      <ThreadRowMenu chat={c} rows={rows} />
    </ContextMenu.Root>
  );
}
