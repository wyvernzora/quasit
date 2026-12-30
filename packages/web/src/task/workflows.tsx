import type { ReactNode } from "react";

import { Note } from "../controls/panel.js";
import { SettingsFailure } from "../controls/read-failure.js";
import type { TaskEntry, TaskRow } from "../tasks/entries.js";
import type { SettingsStore } from "../settings/use-document.js";
import { useWorkflowLive } from "../workflows/use-live.js";
import { useWorkflowActions } from "../workflows/actions.js";
import { WorkflowsTable } from "../workflows/table.js";

import { useDraftedGrants } from "./drafted-grants.js";
import { NewWorkflow } from "./new-workflow.js";
import { noWorkflowNote, taskWorkflowRows } from "./workflow-rows.js";

interface Props {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
  readonly settings: SettingsStore;
  /** Whether the tab is shown, which is when the workflows' runs and next times refresh. */
  readonly active: boolean;
}

/**
 * A task's Workflows tab: the workflows list's table, its switches and its "Run once now" included, narrowed to the
 * workflows that start the task, or with none, what else uses it and a button that opens a new workflow starting it.
 * A failed read of the settings is shown over what was read before, as the workflows list shows it.
 */
export function TaskWorkflows({ row: listed, tasks, settings, active }: Props) {
  const { row } = useDraftedGrants({ row: listed, tasks });
  const { task } = row;
  const rows = taskWorkflowRows(settings.state.answer, task.name);
  const live = useWorkflowLive(
    (rows ?? []).map(({ workflow }) => workflow.id),
    active,
  );
  const actions = useWorkflowActions(settings);
  const { error, busy } = settings.state;
  const failure = error !== undefined && <SettingsFailure error={error} />;
  if (rows === undefined) {
    return failure || <p className="text-muted-foreground">Reading the workflows…</p>;
  }
  if (rows.length === 0) {
    return newWorkflowNote(row, failure);
  }
  return (
    <>
      {failure}
      <WorkflowsTable
        rows={rows}
        last={live.last}
        nextAt={live.nextAt}
        busy={busy !== undefined}
        onSwitch={workflow => {
          actions.toggle(workflow, "Settings apply at once; nothing to publish.");
        }}
        onRunOnce={actions.run}
      />
    </>
  );
}

/** With no workflow starting the task, what else uses it and a button that opens a new workflow starting it. */
function newWorkflowNote(row: TaskRow, failure: ReactNode) {
  const { task } = row;
  const note = noWorkflowNote(task.name, row);
  return (
    <>
      {failure}
      <Note title={note.title} action={<NewWorkflow task={task.name} icon="plus" />}>
        {note.text}
      </Note>
    </>
  );
}
