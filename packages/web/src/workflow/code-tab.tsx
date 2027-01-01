import type { SavedTask } from "@quasit/api/internal";

import { CodeLines } from "../code/blocks.js";
import { cn } from "../components/ui/utils.js";
import { ConsoleButton } from "../controls/button.js";
import { Chip } from "../controls/chip.js";
import { Icon } from "../controls/icon.js";
import { Panel } from "../controls/panel.js";
import { taskHash } from "../routes/hashes.js";
import { shortName } from "../tasks/sets.js";
import type { LiveWorkflow } from "../workflows/live/entries.js";

interface Props {
  readonly workflow: LiveWorkflow;
  readonly workflows: readonly LiveWorkflow[];
  /** The published task it starts, if there is one. */
  readonly task: SavedTask | undefined;
}

/** A workflow's Code tab: its task's source, read-only, under which other workflows a change to it reaches. */
export function WorkflowCode({ workflow, workflows, task }: Props) {
  if (!task) {
    return <p className="text-muted-foreground">There is no published task with the ID {workflow.taskId}.</p>;
  }
  const file = task.driver === "typescript" ? "task.ts" : "task.md";
  const others = workflows.filter(one => one.taskId === task.taskId && one.workflowId !== workflow.workflowId);
  return (
    <Panel aria-label="Code" className="gap-0 overflow-hidden p-0">
      {codeBar(shortName(task.name) + "/" + file, task.name)}
      <div className={cn("flex items-center gap-2 px-3.5 py-2", others.length > 0 ? "bg-warn-fill" : "bg-secondary")}>
        <Icon name="info" />
        {othersText(others, shortName(task.name))}
      </div>
      <CodeLines lines={task.source.split("\n")} path={file} />
    </Panel>
  );
}

function othersText(others: readonly LiveWorkflow[], task: string) {
  if (others.length === 0) {
    return "No other workflow starts " + task + ".";
  }
  const names = others.map(({ name }) => name).join(", ");
  return `Also started by ${names}. A change to ${task} reaches ${others.length > 1 ? "them" : "it"} too.`;
}

/** The bar over the code: the file, and a button that opens the task to edit it. */
const codeBar = (label: string, task: string) => (
  <div className="flex flex-wrap items-center gap-2.5 border-b border-hairline px-3.5 py-2.5">
    <span className="font-mono text-[12.5px] font-semibold">{label}</span>
    <Chip>Published, read-only</Chip>
    <span className="flex-1" />
    <ConsoleButton
      onClick={() => {
        location.hash = taskHash(task);
      }}
    >
      <Icon name="task" />
      Open task to edit
    </ConsoleButton>
  </div>
);
