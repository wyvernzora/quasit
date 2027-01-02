import { ConsoleButton } from "../../controls/button.js";
import { Note, Panel } from "../../controls/panel.js";
import { ReadFailure, Reading } from "../../controls/read-failure.js";
import { workspace } from "../../saved/workspace.js";

import { HistoryEntry } from "./entry.js";
import { historyRows } from "./rows.js";
import { useHistory } from "./use-history.js";

/** A task's History tab: what was published of it, the newest first. */
export function TaskHistory({ taskId }: { readonly taskId: string }) {
  const liveSnapshotId = workspace.useSnapshot().value?.liveSnapshotId;
  const { history, error, isReading, readAgain, readEarlier } = useHistory(taskId, liveSnapshotId);
  if (!history) {
    return <Reading what="The history" error={error} onRetry={readAgain} />;
  }
  return (
    <>
      {error !== undefined && <ReadFailure what="The history" error={error} onRetry={readAgain} />}
      {history.changes.length === 0 ? (
        <Note title="Never published">Each version that is published is listed here.</Note>
      ) : (
        <Panel className="gap-0 divide-y divide-hairline py-0">
          {historyRows(history).map(row => (
            <HistoryEntry key={row.change.activationId} taskId={taskId} row={row} />
          ))}
        </Panel>
      )}
      {history.next !== undefined && (
        <p className="flex flex-wrap items-center gap-2.5 text-ink-2">
          <ConsoleButton onClick={readEarlier}>Show earlier</ConsoleButton>
          <span role="status">{isReading && "Reading…"}</span>
        </p>
      )}
    </>
  );
}
