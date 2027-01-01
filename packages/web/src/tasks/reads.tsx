import { ReadFailure, Reading } from "../controls/read-failure.js";
import { draft, live } from "../saved/members.js";
import { settings } from "../saved/settings.js";
import { refreshWorkspace, workspace } from "../saved/workspace.js";

/** That the tasks are being read, and what could not be, be it over what was read of it before. */
export function TaskReads() {
  const { error } = workspace.useSnapshot();
  const tasks = draft.useSnapshot();
  const published = live.useSnapshot().error;
  const unread = settings.useSnapshot().error;
  if (error !== undefined) {
    return <ReadFailure what="The workspace" error={error} onRetry={() => void refreshWorkspace()} />;
  }
  return (
    <>
      {(tasks.value === undefined || tasks.error !== undefined) && (
        <Reading what="The tasks" error={tasks.error} onRetry={() => void draft.refresh()} />
      )}
      {published !== undefined && (
        <ReadFailure what="What is published" error={published} onRetry={() => void live.refresh()} />
      )}
      {unread !== undefined && (
        <ReadFailure what="The settings" error={unread} onRetry={() => void settings.refresh()} />
      )}
    </>
  );
}
