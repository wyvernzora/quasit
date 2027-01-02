import { TableHeader } from "../../components/ui/table.js";
import { Cell, DataBody, DataRow, DataTable, HeadCell } from "../../controls/data-table.js";
import { SwitchButton } from "../../controls/switch-button.js";
import { TextLink } from "../../controls/text-link.js";
import { taskHash, automationHash } from "../../routes/hashes.js";
import { live } from "../../saved/members.js";
import { BreakingText, LastRun, TriggerText } from "../cells.js";
import { useIsChanging } from "../change/entry.js";
import { NotKnown } from "../change/not-known.js";
import { CannotRun } from "../live/cannot-run.js";
import { type LiveTasks, type LiveAutomation, producerWords, taskName } from "../live/entries.js";
import type { NewestRun } from "../live/newest.js";
import { NextRun } from "../live/next-run.js";
import { runAction, RunOnceButton } from "../live/run-once.js";
import { switchAction } from "../live/switch.js";

export interface TableProps {
  readonly automations: readonly LiveAutomation[];
  readonly tasks: LiveTasks;
  readonly newest: (automationId: string) => NewestRun | undefined;
  readonly onSwitch: (automation: LiveAutomation) => void;
  /** The automation that is asked about, where what came of its switch is told as well. */
  readonly askedId: string | undefined;
}

const columns = [
  ["On", "w-[10%]"],
  ["Automation", "w-[22%]"],
  ["Task", "w-[20%]"],
  ["Trigger", "w-[23%]"],
  ["Last run", "w-[13%]"],
  ["", "w-[12%]"],
] as const;

export function AutomationsTable({ automations, ...cells }: TableProps) {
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
        {automations.map(automation => (
          <AutomationRow key={automation.automationId} automation={automation} {...cells} />
        ))}
      </DataBody>
    </DataTable>
  );
}

/** An automation's row. Its state goes under its name. */
function AutomationRow({
  automation,
  tasks,
  ...given
}: Omit<TableProps, "automations"> & { automation: LiveAutomation }) {
  const { newest, onSwitch, askedId } = given;
  const { automationId, name, taskId, producer } = automation;
  return (
    <DataRow>
      <Cell>
        <AutomationSwitch automation={automation} onSwitch={onSwitch} />
      </Cell>
      <Cell className="[overflow-wrap:anywhere]">
        <TextLink href={automationHash(automationId)}>{name}</TextLink>
        <CannotRun automation={automation} />
        <Unsettled automation={automation} isAsked={askedId === automationId} />
      </Cell>
      <Cell className="[overflow-wrap:anywhere]">
        <TextLink href={taskHash(taskId)}>
          <BreakingText>{taskName(taskId, tasks)}</BreakingText>
        </TextLink>
      </Cell>
      <Cell className="[overflow-wrap:anywhere]">
        <TriggerText words={producerWords(producer, tasks)} />
        <NextRun automation={automation} />
      </Cell>
      <Cell>
        <LastRun run={newest(automationId)} now={Date.now()} />
      </Cell>
      <Cell className="@max-3xl/rows:[&_button]:min-w-[102px] @max-3xl/rows:[&_button]:py-1 @max-3xl/rows:[&_button]:whitespace-normal">
        {producer.kind === "poll" ? (
          <span className="text-[12.5px] text-muted-foreground">Runs only on the items it polls</span>
        ) : (
          <RunOnceButton automation={automation} small />
        )}
      </Cell>
    </DataRow>
  );
}

/** The switch of an automation. To go on, it waits until the tasks are read, which the question before that names. */
export function AutomationSwitch({
  automation,
  onSwitch,
}: {
  automation: LiveAutomation;
  onSwitch: TableProps["onSwitch"];
}) {
  const { automationId, name, enabled } = automation;
  const isUnread = live.useSnapshot().value === undefined;
  const isWaiting = useIsChanging(switchAction(automationId)) || (isUnread && !enabled);
  return (
    <SwitchButton
      on={enabled}
      isWaiting={isWaiting}
      label={"Switch " + name + (enabled ? " off" : " on")}
      onToggle={() => {
        onSwitch(automation);
      }}
    />
  );
}

interface UnsettledProps {
  readonly automation: LiveAutomation;
  /** Whether the question about its switch is there, which tells what came of that itself. */
  readonly isAsked: boolean;
}

/** That it is not known what came of the switch of an automation, or of its run by hand. */
export const Unsettled = ({ automation: { automationId, name }, isAsked }: UnsettledProps) => (
  <>
    {!isAsked && <NotKnown action={switchAction(automationId)} what={name + " was switched"} />}
    <NotKnown action={runAction(automationId)} what={"a run of " + name + " was started"} />
  </>
);
