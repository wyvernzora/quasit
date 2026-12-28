import type { RunSummary } from "../api/client.js";
import { TableHeader } from "../components/ui/table.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../controls/data-table.js";
import { taskHash, workflowHash } from "../routes/hashes.js";
import { type Problem, rowStatus, type Workflow } from "../settings/document.js";
import { SwitchButton } from "../controls/switch-button.js";
import { shortName } from "../tasks/sets.js";
import { TextLink } from "../controls/text-link.js";

import { nextRunText } from "./next-run.js";
import { LastRun, RunOnceButton, TriggerText } from "./cells.js";
import { triggerWords } from "./words.js";

/** A row of the table: a workflow of the document, at its index there, with the server's problem with it. */
export interface WorkflowRow {
  readonly workflow: Workflow;
  readonly problem: Problem | undefined;
}

interface Props {
  readonly rows: readonly WorkflowRow[];
  readonly last: (id: string) => RunSummary | null | undefined;
  readonly nextAt: (id: string) => number | undefined;
  /** A write is in flight, so no switch takes another. */
  readonly busy: boolean;
  readonly onSwitch: (workflow: Workflow) => void;
  readonly onRunOnce: (workflow: Workflow) => void;
}

const columns = [
  ["On", "w-[9%]"],
  ["Workflow", "w-[22%]"],
  ["Task", "w-[15%]"],
  ["Trigger", "w-[21%]"],
  ["Last run", "w-[13%]"],
  ["Next run", "w-[11%]"],
  ["", "w-[9%]"],
] as const;

/**
 * One row per workflow, as the design's list tables them: its switch, its name with what the server cannot run of it,
 * its task, its trigger in words, its newest run, when it next runs, and a button that runs it once now, which a
 * broken workflow cannot.
 */
export function WorkflowsTable({ rows, last, nextAt, busy, onSwitch, onRunOnce }: Props) {
  const now = Date.now();
  return (
    <DataTable>
      <TableHeader>
        <DataRow>
          {columns.map(([title, width]) => (
            <HeadCell key={title} className={width}>
              {title}
            </HeadCell>
          ))}
        </DataRow>
      </TableHeader>
      <DataBody>
        {rows.map(({ workflow, problem }) => {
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
              <Cell>
                <TextLink href={workflowHash(workflow.id)}>{workflow.name}</TextLink>
                {problem && <span className="block text-[12.5px] text-warn">{problem.message}</span>}
              </Cell>
              <Cell>
                <TextLink href={taskHash(workflow.task)} title={workflow.task}>
                  {shortName(workflow.task)}
                </TextLink>
              </Cell>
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
        })}
      </DataBody>
    </DataTable>
  );
}
