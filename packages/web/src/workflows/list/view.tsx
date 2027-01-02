import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Page, PageHeader } from "../../controls/page-header.js";
import { Note, PanelTitle } from "../../controls/panel.js";
import { ReadFailure, SettingsFailure } from "../../controls/read-failure.js";
import { newWorkflowHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { settings } from "../../saved/settings.js";
import { byName, setText } from "../../tasks/sets.js";
import { SetsPanel } from "../../tasks/sets-panel.js";
import type { LiveWorkflow } from "../live/entries.js";
import { useNewestRuns } from "../live/newest.js";
import { useSwitch } from "../live/switch.js";

import { type TableProps, WorkflowsTable } from "./table.js";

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

/** The workflows beside their sets, those of one set alone where the list is narrowed to it. */
function listed(all: readonly LiveWorkflow[], set: string | undefined, table: Omit<TableProps, "workflows">) {
  const workflows = all.filter(workflow => set === undefined || setIn(workflow) === set);
  return (
    <div className="grid grid-cols-[240px_minmax(0,1fr)] items-start gap-3.5">
      <SetsPanel view="workflows" sets={all.map(setIn)} current={set} />
      <div className="flex min-w-0 flex-col gap-2">
        {set !== undefined && <PanelTitle>{"Set " + setText(set)}</PanelTitle>}
        {workflows.length === 0 ? (
          <Note title="No workflows in this set" />
        ) : (
          <WorkflowsTable workflows={workflows} {...table} />
        )}
      </div>
    </div>
  );
}

const setIn = ({ set }: LiveWorkflow) => set ?? "";

interface Props {
  readonly active: boolean;
  /** The set that the list is narrowed to, none for all workflows. */
  readonly set: string | undefined;
}

/**
 * The workflows of the live settings by their names, beside their sets: each with its switch, its trigger and its newest run, read again
 * while the list is `active`, and a button that runs it once now.
 */
export function WorkflowList({ active, set }: Props) {
  const { value: now, error } = settings.useSnapshot();
  const tasks = live.useSnapshot();
  const workflows = now?.workflows.toSorted((a, b) => byName(a.name, b.name));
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
          : listed(workflows, set, { tasks: tasks.value?.tasks, newest, onSwitch: toggle, askedId })}
    </Page>
  );
}
