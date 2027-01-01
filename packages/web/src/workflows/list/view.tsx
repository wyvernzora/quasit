import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Page, PageHeader } from "../../controls/page-header.js";
import { Note } from "../../controls/panel.js";
import { ReadFailure, SettingsFailure } from "../../controls/read-failure.js";
import { newWorkflowHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { settings } from "../../saved/settings.js";
import { pathOrder } from "../../tasks/sets.js";
import { useNewestRuns } from "../live/newest.js";
import { useSwitch } from "../live/switch.js";

import { WorkflowsTable } from "./table.js";

const newButton = (look: "plain" | "now") => (
  <ConsoleButton
    look={look}
    onClick={() => {
      location.hash = newWorkflowHash();
    }}
  >
    <Icon name="plus" />
    New workflow
  </ConsoleButton>
);

const emptyNote = (
  <Note title="No workflows yet" action={newButton("now")}>
    A workflow starts a task on a schedule, or each time a polling task returns items. Saving one applies at once.
  </Note>
);

const tasksFailure = (error: string | undefined) =>
  error !== undefined && <ReadFailure what="The tasks" error={error} onRetry={() => void live.refresh()} />;

/**
 * The workflows of the live settings by their names: each with its switch, its trigger and its newest run, read again
 * while the list is `active`, and a button that runs it once now.
 */
export function WorkflowList({ active }: { readonly active: boolean }) {
  const { value: now, error } = settings.useSnapshot();
  const tasks = live.useSnapshot();
  const workflows = now?.workflows.toSorted((a, b) => pathOrder(a.name, b.name));
  const newest = useNewestRuns(now?.workflows.map(({ workflowId }) => workflowId) ?? [], active);
  const { question, toggle, askedId } = useSwitch();
  return (
    <Page label="Workflows">
      <PageHeader title="Workflows" actions={newButton("plain")} />
      {error !== undefined && <SettingsFailure error={error} />}
      {now && tasksFailure(tasks.error)}
      {question}
      {workflows === undefined
        ? error === undefined && <p className="text-muted-foreground">Reading the workflows…</p>
        : workflows.length === 0
          ? emptyNote
          : WorkflowsTable({ workflows, tasks: tasks.value?.tasks, newest, onSwitch: toggle, askedId })}
    </Page>
  );
}
