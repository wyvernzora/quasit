import { TableHeader } from "../../components/ui/table.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../../controls/data-table.js";
import { SwitchButton } from "../../controls/switch-button.js";
import { TextLink } from "../../controls/text-link.js";
import { taskHash, workflowHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { BreakingText, LastRun, TriggerText } from "../cells.js";
import { useIsChanging } from "../change/entry.js";
import { NotKnown } from "../change/not-known.js";
import { CannotRun } from "../live/cannot-run.js";
import { type LiveTasks, type LiveWorkflow, producerWords, taskName } from "../live/entries.js";
import type { NewestRun } from "../live/newest.js";
import { NextRun } from "../live/next-run.js";
import { runAction, RunOnceButton } from "../live/run-once.js";
import { switchAction } from "../live/switch.js";

export interface TableProps {
  readonly workflows: readonly LiveWorkflow[];
  readonly tasks: LiveTasks;
  readonly newest: (workflowId: string) => NewestRun | undefined;
  readonly onSwitch: (workflow: LiveWorkflow) => void;
  /** The workflow that is asked about, where what came of its switch is told as well. */
  readonly askedId: string | undefined;
}

const columns = [
  ["On", "w-[10%]"],
  ["Workflow", "w-[22%]"],
  ["Task", "w-[20%]"],
  ["Trigger", "w-[23%]"],
  ["Last run", "w-[13%]"],
  ["", "w-[12%]"],
] as const;

export function WorkflowsTable({ workflows, ...cells }: TableProps) {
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
        {workflows.map(workflow => (
          <WorkflowRow key={workflow.workflowId} workflow={workflow} {...cells} />
        ))}
      </DataBody>
    </DataTable>
  );
}

/** A workflow's row. Its state goes under its name. */
function WorkflowRow({ workflow, tasks, ...given }: Omit<TableProps, "workflows"> & { workflow: LiveWorkflow }) {
  const { newest, onSwitch, askedId } = given;
  const { workflowId, name, taskId, producer } = workflow;
  return (
    <DataRow>
      <Cell>
        <WorkflowSwitch workflow={workflow} onSwitch={onSwitch} />
      </Cell>
      <Cell className="[overflow-wrap:anywhere]">
        <TextLink href={workflowHash(workflowId)}>{name}</TextLink>
        <CannotRun workflow={workflow} />
        <Unsettled workflow={workflow} isAsked={askedId === workflowId} />
      </Cell>
      <Cell className="[overflow-wrap:anywhere]">
        <TextLink href={taskHash(taskId)}>
          <BreakingText>{taskName(taskId, tasks)}</BreakingText>
        </TextLink>
      </Cell>
      <Cell className="[overflow-wrap:anywhere]">
        <TriggerText words={producerWords(producer, tasks)} />
        <NextRun workflow={workflow} />
      </Cell>
      <Cell>
        <LastRun run={newest(workflowId)} now={Date.now()} />
      </Cell>
      <Cell className="@max-3xl/rows:[&_button]:min-w-[102px] @max-3xl/rows:[&_button]:py-1 @max-3xl/rows:[&_button]:whitespace-normal">
        {producer.kind === "poll" ? (
          <span className="text-[12.5px] text-muted-foreground">Runs only on the items it polls</span>
        ) : (
          <RunOnceButton workflow={workflow} small />
        )}
      </Cell>
    </DataRow>
  );
}

/** The switch of a workflow. To go on, it waits until the tasks are read, which the question before that names. */
export function WorkflowSwitch({ workflow, onSwitch }: { workflow: LiveWorkflow; onSwitch: TableProps["onSwitch"] }) {
  const { workflowId, name, enabled } = workflow;
  const isUnread = live.useSnapshot().value === undefined;
  const isWaiting = useIsChanging(switchAction(workflowId)) || (isUnread && !enabled);
  return (
    <SwitchButton
      on={enabled}
      isWaiting={isWaiting}
      label={"Switch " + name + (enabled ? " off" : " on")}
      onToggle={() => {
        onSwitch(workflow);
      }}
    />
  );
}

interface UnsettledProps {
  readonly workflow: LiveWorkflow;
  /** Whether the question about its switch is there, which tells what came of that itself. */
  readonly isAsked: boolean;
}

/** That it is not known what came of the switch of a workflow, or of its run by hand. */
export const Unsettled = ({ workflow: { workflowId, name }, isAsked }: UnsettledProps) => (
  <>
    {!isAsked && <NotKnown action={switchAction(workflowId)} what={name + " was switched"} />}
    <NotKnown action={runAction(workflowId)} what={"a run of " + name + " was started"} />
  </>
);
