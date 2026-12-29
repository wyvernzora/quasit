import type { ReadWorkspaceFiles200 } from "@quasit/api";

import { Chip } from "../controls/chip.js";
import { CodeLines } from "../code/blocks.js";
import { cn } from "../components/ui/utils.js";
import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Panel } from "../controls/panel.js";
import { ReadFailure } from "../controls/read-failure.js";
import { taskHash } from "../routes/hashes.js";
import type { Workflow } from "../settings/document.js";
import type { TaskEntry } from "../tasks/entries.js";
import { unlistedText } from "../tasks/unlisted.js";
import { codeChip, codeFile, othersText } from "../task/code/implementation.js";

interface Props {
  readonly workflow: Workflow;
  readonly workflows: readonly Workflow[];
  /** The task it starts, `undefined` when the server lists none of that name. */
  readonly task: TaskEntry | undefined;
  /** The workspace's files, until they and the tasks are read `undefined`. */
  readonly files: ReadWorkspaceFiles200 | undefined;
  readonly error: string | undefined;
  /** Read the tasks and the files again. */
  readonly onRetry: () => void;
}

const muted = "text-muted-foreground";

/** A workflow's Code tab: its task's file, read-only, under which other workflows a change to it reaches. */
export function WorkflowCode({ workflow, workflows, task, files, error, onRetry }: Props) {
  if (error !== undefined) {
    return <ReadFailure what="The files" error={error} onRetry={onRetry} />;
  }
  if (files === undefined) {
    return <p className={muted}>Reading the files…</p>;
  }
  if (task === undefined) {
    return <p className={muted}>The server lists no task named {workflow.task}.</p>;
  }
  if (task.unlisted !== undefined) {
    return <p className={muted}>{unlistedText(task.unlisted)}</p>;
  }
  const file = codeFile(task.path, files.files);
  const others = othersText(workflows, workflow);
  return (
    <Panel aria-label="Code" className="gap-0 overflow-hidden p-0">
      {codeBar(file?.label ?? task.path, task.name, files.commit)}
      <div className={cn("flex items-center gap-2 px-3.5 py-2", others.shared ? "bg-warn-fill" : "bg-secondary")}>
        <Icon name="info" />
        {others.text}
      </div>
      {file ? (
        <CodeLines lines={file.text.split("\n")} path={file.name} />
      ) : (
        <p className={cn("px-3.5 py-2", muted)}>The workspace has no task.ts or task.md for this task.</p>
      )}
    </Panel>
  );
}

/** The bar over the code: the file, the commit it was read at, and a button that opens the task to edit it. */
const codeBar = (label: string | undefined, task: string, commit: string | undefined) => (
  <div className="flex flex-wrap items-center gap-2.5 border-b border-hairline px-3.5 py-2.5">
    <span className="font-mono text-[12.5px] font-semibold">{label}</span>
    <Chip>{codeChip(commit)}</Chip>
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
