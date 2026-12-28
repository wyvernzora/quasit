import { type CallNode, type ContractsAnswer, mayCall } from "../tasks/may-call.js";
import { inputText } from "../overview/bindings.js";
import { Arrow } from "../overview/arrow.js";
import { Box } from "../overview/box.js";
import { BoxColumn } from "../overview/column.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure } from "../controls/read-failure.js";
import { taskHash } from "../routes/hashes.js";
import type { Problem, Workflow } from "../settings/document.js";
import { shortName } from "../tasks/sets.js";
import { kindText, type TaskEntry } from "../tasks/entries.js";

import { CallBox, TriggerBox } from "./nodes.js";

interface Props {
  readonly workflow: Workflow;
  /** The workspace's tasks, until they are read `undefined`. */
  readonly tasks: readonly TaskEntry[] | undefined;
  readonly contracts: ContractsAnswer | undefined;
  readonly problems: readonly Problem[];
  /** The first of the tasks and the contracts that could not be read, under what it may call. */
  readonly failure: { readonly what: string; readonly error: string; readonly onRetry: () => void } | undefined;
}

const heading = "text-[13px] font-bold text-ink-2";

/**
 * What starts the workflow, the task it starts and what that task may call, in three columns joined by arrows, the
 * first carrying the fixed input, and why what it may call could not be read.
 */
export function WorkflowOverview({ workflow, tasks, contracts, problems, failure }: Props) {
  const task = tasks?.find(entry => entry.name === workflow.task);
  const input = inputText(workflow.input);
  const nodes = task && tasks ? mayCall(task, tasks, contracts, problems) : [];
  return (
    <Panel role="region" aria-labelledby="overview-title" className="gap-3 border-node px-[18px] py-4">
      <div className="flex items-center gap-2.5">
        <PanelTitle id="overview-title">Overview</PanelTitle>
        <Help>What starts it, and what it may call</Help>
      </div>
      <div className="grid grid-cols-[minmax(200px,1fr)_120px_minmax(200px,1fr)_56px_minmax(220px,1.15fr)] gap-y-2">
        <h3 className={heading}>Trigger</h3>
        <span />
        <h3 className={heading}>Task</h3>
        <span />
        <h3 className={heading}>May call</h3>
        <div className="flex min-w-0 flex-col gap-1.5 self-center">
          <TriggerBox workflow={workflow} />
        </div>
        <Arrow {...(input && { above: input, below: "fixed input" })} />
        {taskBox(workflow, task, tasks)}
        <Arrow />
        {callsColumn({ tasks, nodes, failure })}
      </div>
    </Panel>
  );
}

/** The task the workflow starts, its kind, or that it does not exist once the tasks are read. */
const taskBox = (workflow: Workflow, task: TaskEntry | undefined, tasks: readonly TaskEntry[] | undefined) => (
  <div className="min-w-0 self-center">
    <Box
      icon="task"
      title={shortName(workflow.task)}
      hint={workflow.task}
      sub={task ? kindText(task.driver) + " task" : tasks && "Does not exist"}
      href={taskHash(workflow.task)}
      current
    />
  </div>
);

interface Calls {
  readonly tasks: readonly TaskEntry[] | undefined;
  readonly nodes: readonly CallNode[];
  readonly failure: Props["failure"];
}

/** What the task may call, once the tasks are read, and why what it may call could not be read. */
const callsColumn = ({ tasks, nodes, failure }: Calls) => (
  <div className="flex min-w-0 flex-col gap-1.5 self-center">
    {tasks === undefined ? null : nodes.length === 0 ? (
      <Help>Nothing: it is granted no tools.</Help>
    ) : (
      <BoxColumn items={nodes} render={node => <CallBox node={node} />} />
    )}
    {failure && <ReadFailure {...failure} />}
  </div>
);
