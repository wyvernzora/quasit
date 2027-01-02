import { inputText, starts } from "../overview/bindings.js";
import { Arrow } from "../overview/arrow.js";
import { Box } from "../overview/box.js";
import { BoxColumn } from "../overview/column.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { StartBox } from "../overview/start-box.js";
import { shortName } from "../tasks/sets.js";
import { kindText } from "../tasks/entries.js";

import { MayCall } from "./may-call/column.js";
import { NewAutomation } from "./new-automation.js";
import type { TaskView } from "./view.js";

/** Three columns and the arrows between them, or all of it below each other where the page is too narrow for that. */
const grid =
  "grid grid-cols-1 gap-y-2 @2xl:grid-rows-[auto_auto_auto] " +
  "@2xl:grid-cols-[minmax(170px,1fr)_minmax(56px,120px)_minmax(170px,1fr)_minmax(40px,56px)_minmax(150px,1.15fr)]";
/** A heading, the boxes and a button, each beside that of the other columns. */
const column = "flex min-w-0 flex-col gap-2 @2xl:row-span-3 @2xl:row-start-1 @2xl:grid @2xl:grid-rows-subgrid";
const heading = "text-[13px] font-bold text-ink-2";

/**
 * What starts the task, the automations that start or poll it, the failure settings and the tasks that call it, then
 * the task itself, then what it may call, in three columns joined by arrows. The first arrow carries the fixed input
 * when one automation alone starts the task.
 */
export function TaskOverview({ view }: { readonly view: TaskView }) {
  const { row, mark } = view;
  const { starters } = row;
  const input = starters.length === 1 ? inputText(starters[0]?.input) : "";
  return (
    <Panel role="region" aria-labelledby="overview-title" className="gap-3 border-node px-[18px] py-4">
      <div className="flex flex-wrap items-center gap-x-2.5">
        <PanelTitle id="overview-title">Overview</PanelTitle>
        <Help>What starts it, and what it may call</Help>
      </div>
      <div className={grid}>
        <div className={column}>
          <h3 className={heading}>Started by</h3>
          {startsColumn(view)}
          <div>
            <NewAutomation taskId={view.session.task.taskId} icon="now" small />
          </div>
        </div>
        <Arrow {...(input && { above: input, below: "fixed input" })} />
        <div className={column}>
          <h3 className={heading}>Task</h3>
          {taskBox(row.task, mark)}
        </div>
        <Arrow />
        <div className={column}>
          <h3 className={heading}>May call</h3>
          <MayCall view={view} />
        </div>
      </div>
    </Panel>
  );
}

function startsColumn({ row, areAutomationsRead }: TaskView) {
  const nothing = areAutomationsRead && <Box icon="off" title="Nothing starts it" sub="Unused" muted />;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 @2xl:self-center">
      {starts(row).length === 0 ? (
        nothing
      ) : (
        <BoxColumn items={starts(row)} render={start => <StartBox start={start} />} />
      )}
      {!areAutomationsRead && <Help>The automations that start it are not read yet.</Help>}
    </div>
  );
}

function taskBox(task: TaskView["row"]["task"], mark: TaskView["mark"]) {
  const prompt = task.driver === "inference";
  return (
    <div className="min-w-0 @2xl:self-center">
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
