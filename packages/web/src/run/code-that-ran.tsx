import type { RunSelection, SavedTask } from "@quasit/api/internal";

import { CodeBlock, Part } from "../code/blocks.js";
import { ReadFailure } from "../controls/read-failure.js";
import { callName } from "../trace/call-facts.js";
import type { Call } from "../trace/call-tree.js";

import { toolLabel, toolSignature } from "./call-code.js";
import { unprovenText } from "./selection.js";
import { sourceOf } from "./sources.js";

interface Props {
  readonly runId: string;
  readonly selection: RunSelection;
  readonly call: Call;
}

/** By the name that the task had then, which is all that a call tells of it. No two tasks of a run have the same. */
const taskIdOf = (selection: RunSelection, { name }: Call) =>
  selection.state === "proven" ? selection.tasks.find(task => task.name === name)?.taskId : undefined;

/**
 * The code a call ran: for a task its source as the run was carried out with it, read once per task while the run is
 * open, and for a tool its signature from what the call recorded.
 */
export function CodeThatRan({ runId, selection, call }: Props) {
  if (!call.task) {
    return (
      <Part title={<Title text={call.name + ": " + toolLabel(call)} />}>
        <CodeBlock lines={toolSignature(call)} path="signature.ts" />
      </Part>
    );
  }
  const taskId = taskIdOf(selection, call);
  return (
    <Part title={<Title text={callName(call)} />}>
      {taskId === undefined ? (
        <p className="text-muted-foreground">{untoldCode(selection)}</p>
      ) : (
        <SourceThatRan source={sourceOf(runId, taskId)} />
      )}
    </Part>
  );
}

const untoldCode = (selection: RunSelection) =>
  selection.state === "proven" ? "It is not told which code this was." : unprovenText(selection) + ".";

const pathOf = ({ driver }: SavedTask) => (driver === "typescript" ? "task.ts" : "task.md");

function SourceThatRan({ source }: { readonly source: ReturnType<typeof sourceOf> }) {
  const { value: task, error } = source.useSnapshot();
  if (error !== undefined) {
    return <ReadFailure what="The code" error={error} onRetry={source.read} />;
  }
  return task ? (
    <CodeBlock lines={task.source.split("\n")} path={pathOf(task)} />
  ) : (
    <p className="text-muted-foreground">Reading the code…</p>
  );
}

function Title({ text }: { readonly text: string }) {
  return (
    <>
      Code that ran: <span className="font-mono text-[12.5px] font-medium">{text}</span>
    </>
  );
}
