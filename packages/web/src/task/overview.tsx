import { useState } from "react";

import { inputText, starts } from "../overview/bindings.js";
import { Arrow } from "../overview/arrow.js";
import { Box } from "../overview/box.js";
import { BoxColumn } from "../overview/column.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { StartBox } from "../overview/start-box.js";
import { shortName } from "../tasks/sets.js";
import { kindText, type TaskEntry } from "../tasks/entries.js";

import { GrantTool } from "./grant-tool/button.js";
import { MayCallColumn } from "./may-call/column.js";
import { NewWorkflow } from "./new-workflow.js";
import type { TaskView } from "./view.js";

const heading = "text-[13px] font-bold text-ink-2";

/**
 * What starts the task, the workflows that start or poll it, the failure settings and the tasks that call it, then the
 * task itself, then what it may call, in three columns joined by arrows. The first arrow carries the fixed input when one workflow alone starts the task.
 */
export function TaskOverview({ view }: { readonly view: TaskView }) {
  const { row, mark } = view;
  const { starters } = row;
  const input = starters.length === 1 ? inputText(starters[0]?.workflow.input) : "";
  const [picks, setPicks] = useState(false);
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
        <h3 className={heading}>May call</h3>
        {startsColumn(view)}
        <Arrow {...(input && { above: input, below: "fixed input" })} />
        {taskBox(row.task, mark)}
        <Arrow />
        <MayCallColumn view={view} />
        <div className="col-start-1 row-start-3">
          <NewWorkflow taskId={view.session.task.taskId} icon="now" small />
        </div>
        <GrantTool view={view} open={picks} onOpen={setPicks} />
      </div>
    </Panel>
  );
}

function startsColumn({ row, areWorkflowsRead }: TaskView) {
  const nothing = areWorkflowsRead && <Box icon="off" title="Nothing starts it" sub="Unused" muted />;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 self-center">
      {starts(row).length === 0 ? (
        nothing
      ) : (
        <BoxColumn items={starts(row)} render={start => <StartBox start={start} />} />
      )}
      {!areWorkflowsRead && <Help>The workflows that start it are not read yet.</Help>}
    </div>
  );
}

function taskBox(task: TaskEntry, mark: TaskView["mark"]) {
  const prompt = task.driver === "inference";
  return (
    <div className="min-w-0 self-center">
      <Box
        icon={prompt ? "model" : "task"}
        title={shortName(task.name)}
        hint={task.name}
        sub={kindText(task.driver) + (mark ? ", " + mark.toLowerCase() : "")}
        current
        drafted={mark !== undefined}
      />
    </div>
  );
}
