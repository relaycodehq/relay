import type { Project } from "../../../shared/projects";
import { WorktreeBranch } from "../changes/WorktreeBranch";
import {
  ProjectBranchPicker,
  type BranchPickInterceptor,
} from "../changes/ProjectBranchPicker";
import type { ProjectCheckout } from "./ThreadWhere";
import type { ThreadWorktree } from "./useThreadWorktree";
import { pickBranch } from "./worktree-start";

/**
 * A started thread's branch. Picking one takes the thread there: the
 * checkout switches when it can, and a branch it can't have, being checked
 * out elsewhere or the checkout busy, moves the thread to a worktree on it.
 */
export function StartedThreadBranch({
  project,
  worktree,
  checkout,
  disabled,
  onStartThread,
}: {
  project: Project;
  worktree: ThreadWorktree;
  checkout: ProjectCheckout;
  disabled: boolean;
  onStartThread?: (text: string, send: boolean) => Promise<void>;
}) {
  if (worktree.inWorktree)
    return (
      <WorktreeBranch
        key={worktree.where}
        projectId={project.id}
        where={worktree.where}
        branch={worktree.branch}
        held={disabled || worktree.selectionDisabled}
        onPick={
          worktree.branchSwitchable
            ? (branch) => void worktree.workOn(branch)
            : undefined
        }
      />
    );
  const moves: BranchPickInterceptor = {
    pick: ({ name, create }, list) => {
      // A new branch is made in the checkout.
      if (create) return true;
      const next = pickBranch({
        mode: "checkout",
        name,
        list,
        checkout: checkout.branch,
        locked: false,
      });
      if (next.kind === "worktree") void worktree.workOn(name);
      return next.kind === "switch";
    },
    refused: ({ name, create }, reason) => {
      if (create) worktree.showError(reason);
      else void worktree.workOn(name);
    },
  };
  return (
    <ProjectBranchPicker
      projectId={project.id}
      branch={checkout.branch}
      disabled={disabled}
      onStartThread={onStartThread}
      // A review only switches the checkout, as it always did.
      intercept={worktree.branchSwitchable ? moves : undefined}
    />
  );
}
