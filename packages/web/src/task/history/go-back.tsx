import type { TaskChange } from "@quasit/api/internal";

import { ConsoleButton } from "../../controls/button.js";
import { Help } from "../../controls/panel.js";
import { goBackHash } from "../../routes/go-back.js";
import { workspace } from "../../saved/workspace.js";

/**
 * The button that leads to the review of going back to what a change left live, unless that is live. The newest change of
 * a task has it too once another task was published since.
 */
export function GoBack({ taskId, change }: { readonly taskId: string; readonly change: TaskChange }) {
  const { liveSnapshotId } = workspace.useSnapshot().value ?? {};
  if (liveSnapshotId === undefined || change.snapshotId === liveSnapshotId) {
    return null;
  }
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
      <ConsoleButton small asChild>
        <a href={goBackHash(change.activationId, taskId)}>Make this state live again…</a>
      </ConsoleButton>
      <Help className="min-w-[200px] flex-1">All tasks go back to what was live then. You see what changes first.</Help>
    </div>
  );
}
