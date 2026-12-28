import { bindingText, inputText, starts } from "../overview/bindings.js";
import { Arrow } from "../overview/arrow.js";
import { Box, BoxColumn } from "../overview/box.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { taskHash } from "../routes/hashes.js";
import { StartBox } from "../overview/start-box.js";
import { shortName } from "../tasks/sets.js";
import { kindText, type TaskEntry, type TaskRow } from "../tasks/entries.js";

interface Props {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
}

const heading = "text-[13px] font-bold text-ink-2";

/**
 * What starts the task, the workflows that start or poll it, the failure settings and the tasks that call it, then the
 * task itself, then what it may call, in three columns joined by arrows. The first arrow carries the fixed input when one workflow alone starts the task.
 */
export function TaskOverview({ row, tasks }: Props) {
  const { task, starters } = row;
  const input = starters.length === 1 ? inputText(starters[0]?.workflow.input) : "";
  const prompt = task.driver === "inference";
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
        <div className="flex min-w-0 flex-col gap-1.5 self-center">
          {starts(row).length === 0 ? (
            <Box icon="off" title="Nothing starts it" sub="Unused" muted />
          ) : (
            <BoxColumn items={starts(row)} render={start => <StartBox start={start} />} />
          )}
        </div>
        <Arrow {...(input && { above: input, below: "fixed input" })} />
        <div className="min-w-0 self-center">
          <Box
            icon={prompt ? "model" : "task"}
            title={shortName(task.name)}
            hint={task.name}
            sub={kindText(task.driver)}
            current
          />
        </div>
        <Arrow />
        <div className="flex min-w-0 flex-col gap-1.5 self-center">
          {task.tools.length === 0 ? (
            <Help>Nothing: it is granted no tools.</Help>
          ) : (
            <BoxColumn
              items={task.tools.map(binding => bindingText(binding, tasks))}
              render={binding => (
                <Box
                  icon={binding.task === undefined ? "conn" : "task"}
                  title={binding.task === undefined ? binding.target : shortName(binding.target)}
                  hint={binding.target}
                  sub={[binding.kind, binding.alias && "as " + binding.alias, binding.pinned]
                    .filter(Boolean)
                    .join(", ")}
                  {...(binding.task === undefined ? {} : { href: taskHash(binding.task) })}
                />
              )}
            />
          )}
        </div>
      </div>
    </Panel>
  );
}
