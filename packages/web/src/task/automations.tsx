import { Note } from "../controls/panel.js";
import { live } from "../saved/members.js";
import { settings } from "../saved/settings.js";
import type { TaskRow } from "../tasks/entries.js";
import { AutomationsTable } from "../automations/list/table.js";
import { useNewestRuns } from "../automations/live/newest.js";
import { StandingUnread } from "../automations/live/standing.js";
import { useSwitch } from "../automations/live/switch.js";

import { NewAutomation } from "./new-automation.js";
import type { TaskView } from "./view.js";
import { noAutomationNote, automationsOf } from "./automation-rows.js";

interface Props {
  readonly view: TaskView;
  /** Whether the tab is shown, which is when the automations' newest runs are read again. */
  readonly active: boolean;
}

/**
 * A task's Automations tab: the table of the automations list, with its switches and its "Run once now", of the
 * automations that start the task, or with none, what else uses it and a button that opens a new automation starting
 * it. What could not be read stands over the tabs.
 */
export function TaskAutomations({ view: { session, row }, active }: Props) {
  const { value: now } = settings.useSnapshot();
  const tasks = live.useSnapshot().value?.tasks;
  const automations = automationsOf(session.task.taskId, now?.automations ?? []);
  const newest = useNewestRuns(
    automations.map(({ automationId }) => automationId),
    active,
  );
  const { question, toggle, askedId } = useSwitch();
  if (now === undefined) {
    return <p className="text-muted-foreground">The automations are not read yet.</p>;
  }
  if (automations.length === 0) {
    return newAutomationNote(session.task.taskId, row);
  }
  return (
    <>
      {question}
      <StandingUnread what="The state of the automations" />
      <AutomationsTable {...{ automations, tasks, newest, askedId }} onSwitch={toggle} />
    </>
  );
}

/** With no automation starting the task, what else uses it and a button that opens a new automation starting it. */
function newAutomationNote(taskId: string, row: TaskRow) {
  const note = noAutomationNote(row.task.name, row);
  return (
    <Note title={note.title} action={<NewAutomation taskId={taskId} icon="plus" />}>
      {note.text}
    </Note>
  );
}
