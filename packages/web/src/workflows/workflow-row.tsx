import { Cell, DataRow } from "../controls/data-table.js";
import { taskHash, workflowHash } from "../routes/hashes.js";
import { type Problem, rowStatus, type Workflow } from "../settings/document.js";
import { SwitchButton } from "../controls/switch-button.js";
import { shortName } from "../tasks/sets.js";
import { TextLink } from "../controls/text-link.js";

import { nextRunText } from "./next-run.js";
import { LastRun, RunOnceButton, TriggerText } from "./cells.js";
import type { TableProps, WorkflowRow } from "./table.js";
import { triggerWords } from "./words.js";

type Cells = Omit<TableProps, "rows"> & { readonly now: number };

/** A workflow's row: its switch, name, task, trigger, newest run, next run and run-once button. */
export function workflowRow(
  { workflow, problem }: WorkflowRow,
  { last, nextAt, busy, onSwitch, onRunOnce, now }: Cells,
) {
  const status = rowStatus(workflow, problem);
  return (
    <DataRow key={workflow.id}>
      <Cell>
        <SwitchButton
          on={workflow.enabled}
          label={"Switch " + workflow.name + (workflow.enabled ? " off" : " on")}
          disabled={busy}
          onToggle={() => {
            onSwitch(workflow);
          }}
        />
      </Cell>
      {nameCells(workflow, problem)}
      <Cell>
        <TriggerText words={triggerWords(workflow.trigger)} />
      </Cell>
      <Cell>
        <LastRun run={last(workflow.id)} now={now} />
      </Cell>
      <Cell>{nextRunText(status, nextAt(workflow.id), now)}</Cell>
      <Cell>
        <RunOnceButton
          workflow={workflow}
          problem={status === "broken" ? problem : undefined}
          small
          onRun={onRunOnce}
        />
      </Cell>
    </DataRow>
  );
}

/** The workflow's name, with what the server cannot run of it, and its task. */
const nameCells = (workflow: Workflow, problem: Problem | undefined) => (
  <>
    <Cell>
      <TextLink href={workflowHash(workflow.id)}>{workflow.name}</TextLink>
      {problem && <span className="block text-[12.5px] text-warn">{problem.message}</span>}
    </Cell>
    <Cell>
      <TextLink href={taskHash(workflow.task)} title={workflow.task}>
        {shortName(workflow.task)}
      </TextLink>
    </Cell>
  </>
);
