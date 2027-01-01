import { Note } from "../controls/panel.js";
import { live } from "../saved/members.js";
import { settings } from "../saved/settings.js";
import type { TaskRow } from "../tasks/entries.js";
import { WorkflowsTable } from "../workflows/list/table.js";
import { useNewestRuns } from "../workflows/live/newest.js";
import { useSwitch } from "../workflows/live/switch.js";

import { NewWorkflow } from "./new-workflow.js";
import type { TaskView } from "./view.js";
import { noWorkflowNote, workflowsOf } from "./workflow-rows.js";

interface Props {
  readonly view: TaskView;
  /** Whether the tab is shown, which is when the workflows' newest runs are read again. */
  readonly active: boolean;
}

/**
 * A task's Workflows tab: the table of the workflows list, with its switches and its "Run once now", of the workflows
 * that start the task, or with none, what else uses it and a button that opens a new workflow starting it. What could
 * not be read stands over the tabs.
 */
export function TaskWorkflows({ view: { session, row }, active }: Props) {
  const { value: now } = settings.useSnapshot();
  const tasks = live.useSnapshot().value?.tasks;
  const workflows = workflowsOf(session.task.taskId, now?.workflows ?? []);
  const newest = useNewestRuns(
    workflows.map(({ workflowId }) => workflowId),
    active,
  );
  const { question, toggle, askedId } = useSwitch();
  if (now === undefined) {
    return <p className="text-muted-foreground">The workflows are not read yet.</p>;
  }
  if (workflows.length === 0) {
    return newWorkflowNote(row);
  }
  return (
    <>
      {question}
      <WorkflowsTable {...{ workflows, tasks, newest, askedId }} onSwitch={toggle} />
    </>
  );
}

/** With no workflow starting the task, what else uses it and a button that opens a new workflow starting it. */
function newWorkflowNote(row: TaskRow) {
  const { task } = row;
  const note = noWorkflowNote(task.name, row);
  return (
    <Note title={note.title} action={<NewWorkflow task={task.name} icon="plus" />}>
      {note.text}
    </Note>
  );
}
