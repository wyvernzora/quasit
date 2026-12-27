import { bindingText, inputText, starterText } from "./overview.js";
import { Arrow } from "./overview-arrow.js";
import { Box, BoxColumn } from "./overview-box.js";
import { Help, Panel, PanelTitle } from "./panel.js";
import { taskHash } from "./route.js";
import { shortName } from "./task-sets.js";
import { kindText, type Starter, type TaskEntry } from "./tasks.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly starters: readonly Starter[];
  readonly callers: readonly string[];
}

/** What starts the task: a workflow or a task that calls it. */
type Start = { readonly workflow: Starter } | { readonly caller: string };

function StartBox({ start }: { readonly start: Start }) {
  if ("caller" in start)
    return (
      <Box
        icon="task"
        title={shortName(start.caller)}
        hint={start.caller}
        sub="Calls it"
        href={taskHash(start.caller)}
      />
    );
  const { workflow, status } = start.workflow;
  return (
    <Box
      icon="clock"
      title={workflow.name}
      sub={starterText(start.workflow)}
      href="#workflows"
      warns={status === "broken"}
    />
  );
}

const heading = "text-[13px] font-bold text-ink-2";

/**
 * What starts the task, the workflows and the tasks that call it, then the task itself, then what it may call, in
 * three columns joined by arrows. The first arrow carries the fixed input when one workflow alone starts the task.
 */
export function TaskOverview({ task, tasks, starters, callers }: Props) {
  const starts: Start[] = [...starters.map(workflow => ({ workflow })), ...callers.map(caller => ({ caller }))];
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
          {starts.length === 0 ? (
            <Box icon="off" title="Nothing starts it" sub="Unused" muted />
          ) : (
            <BoxColumn items={starts} render={start => <StartBox start={start} />} />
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
