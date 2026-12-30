import { useState } from "react";

import { inputText, starts } from "../overview/bindings.js";
import { Arrow } from "../overview/arrow.js";
import { Box } from "../overview/box.js";
import { BoxColumn } from "../overview/column.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import type { Problem } from "../settings/document.js";
import { StartBox } from "../overview/start-box.js";
import { shortName } from "../tasks/sets.js";
import { kindText, type TaskEntry, type TaskRow } from "../tasks/entries.js";

import { GrantToTask } from "./grant-to-task/button.js";
import { GrantTool } from "./grant-tool/button.js";
import { callsOf } from "./may-call/calls.js";
import { MayCallColumn, MayCallHeading } from "./may-call/column.js";
import { heldGrants, useGrantEdits } from "./may-call/edits.js";
import { grantsOf } from "./may-call/grants.js";
import type { useManifestFile } from "./manifest/file.js";
import { NewWorkflow } from "./new-workflow.js";
import type { TaskReads } from "./reads.js";

interface Props {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** How many of the draft's files are the task's, none while the draft has no changes. */
  readonly changed: number | undefined;
  /** The settings' problems, which say which connections are broken. */
  readonly problems: readonly Problem[];
  readonly reads: TaskReads;
  /** The task's `task.yaml`, none for a task whose files are not listed. */
  readonly file: ReturnType<typeof useManifestFile> | undefined;
}

const heading = "text-[13px] font-bold text-ink-2";

/**
 * What starts the task, the workflows that start or poll it, the failure settings and the tasks that call it, then the
 * task itself, then what it may call, in three columns joined by arrows. The first arrow carries the fixed input when one workflow alone starts the task.
 */
export function TaskOverview({ row, tasks, commit, changed = 0, problems, reads: { contracts, check }, file }: Props) {
  const { task, starters } = row;
  const input = starters.length === 1 ? inputText(starters[0]?.workflow.input) : "";
  const calls = callsOf(task, check);
  const edits = useGrantEdits(file);
  const grants = heldGrants(grantsOf(task, { tasks, contracts: contracts.data, problems }, calls), edits);
  const pickerOf = usePickers();
  return (
    <Panel role="region" aria-labelledby="overview-title" className="gap-3 border-node px-[18px] py-4">
      <div className="flex items-center gap-2.5">
        <PanelTitle id="overview-title">Overview</PanelTitle>
        <Help>What starts it, and what it may call</Help>
      </div>
      <div className="grid grid-cols-[minmax(200px,1fr)_120px_minmax(200px,1fr)_56px_minmax(220px,1.15fr)] gap-y-2">
        <h3 className={heading}>Started by</h3>
        <span />
        <h3 className={heading}>Task</h3>
        <span />
        <MayCallHeading grants={grants} />
        {startsColumn(row)}
        <Arrow {...(input && { above: input, below: "fixed input" })} />
        {taskBox(task, changed > 0)}
        <Arrow />
        <MayCallColumn {...{ task, grants, contracts, calls, edits }} />
        <GrantToTask {...{ task, tasks, commit }} {...pickerOf("task")}>
          <NewWorkflow task={task.name} icon="now" small />
        </GrantToTask>
        <GrantTool {...{ task, tasks, contracts, file }} {...pickerOf("tool")} />
      </div>
    </Panel>
  );
}

/** Which of the overview's two pickers is open, one at a time: what is picked in one goes as the other opens. */
function usePickers() {
  const [shown, setShown] = useState<"task" | "tool">();
  return (picker: "task" | "tool") => ({
    open: shown === picker,
    onOpen: (open: boolean) => {
      setShown(open ? picker : undefined);
    },
  });
}

function startsColumn(row: TaskRow) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 self-center">
      {starts(row).length === 0 ? (
        <Box icon="off" title="Nothing starts it" sub="Unused" muted />
      ) : (
        <BoxColumn items={starts(row)} render={start => <StartBox start={start} />} />
      )}
    </div>
  );
}

function taskBox(task: TaskEntry, drafted: boolean) {
  const prompt = task.driver === "inference";
  return (
    <div className="min-w-0 self-center">
      <Box
        icon={prompt ? "model" : "task"}
        title={shortName(task.name)}
        hint={task.name}
        sub={kindText(task.driver) + (drafted ? ", changed in draft" : "")}
        current
        drafted={drafted}
      />
    </div>
  );
}
