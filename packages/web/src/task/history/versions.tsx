import type { SavedTask } from "@quasit/api/internal";

import { Help } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { changedFields } from "../../draft/drop/change.js";
import { usePoll } from "../../reads/hooks.js";
import { TaskChanges } from "../../review/changes/task-changes.js";
import { readBothVersions } from "../../saved/history.js";
import { namesInEither } from "../../tasks/linked.js";

import type { HistoryRow } from "./rows.js";

interface Props {
  readonly taskId: string;
  readonly row: HistoryRow;
}

/** What a change made of the task, beside the version before it. */
export function Versions({ taskId, row: { change, earlier } }: Props) {
  const load = () => readBothVersions(taskId, change, earlier);
  const { data, error, reload } = usePoll(load, 0, true, change.activationId);
  if (!data) {
    return <Reading what="The version" error={error} onRetry={reload} />;
  }
  return (
    <div className="mt-2.5 flex min-w-0 flex-col gap-3">
      <Compared {...data} />
    </div>
  );
}

/** The lines that differ, or all of a version that has no other beside it. */
export function Compared({ before, after }: { readonly before: SavedTask | null; readonly after: SavedTask | null }) {
  const fields = before && after ? changedFields(before, after) : [];
  return before && after && fields.length === 0 ? (
    <Help>Both versions read the same.</Help>
  ) : (
    <TaskChanges {...{ before, after, fields }} nameOf={namesInEither()} />
  );
}
