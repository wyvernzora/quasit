import type { DraftFiles } from "../draft/server.js";
import { useDraftState } from "../draft/store.js";
import { grantsIn } from "../manifest/new-grants.js";
import { calledBy, isUnloaded, type TaskEntry, type TaskRow, type TasksAnswer } from "../tasks/entries.js";
import { useWorkingTasks } from "../tasks/working.js";

/**
 * `tasks`, each with what its `task.yaml` binds as the page has the draft: the list lags a write and a read, and is of
 * Published alone on a server without `--overlays`. A file the draft does not hold binds what `published` lists, and one
 * that cannot be read what the list says. A task that does not load stays as listed, since what it calls is not known.
 */
export function draftedGrants(
  tasks: readonly TaskEntry[],
  files: DraftFiles,
  published: TasksAnswer | undefined,
): TaskEntry[] {
  const deployed = new Map(published?.tasks.map(({ name, tools }) => [name, tools]));
  return tasks.map(task => {
    if (isUnloaded(task)) {
      return task;
    }
    const text = files.get((task.path ?? "") + "/task.yaml");
    const tools = typeof text === "string" ? grantsIn(text) : deployed.get(task.name);
    return { ...task, tools: tools ?? task.tools };
  });
}

/**
 * `task` with what `text`, its `task.yaml` as the page read it, binds, so that a grant is shown and edited by one text:
 * a list of tasks can be older than the files. As listed for a task that does not load or a text that cannot be read.
 */
export function boundBy(task: TaskEntry, text: string | null | undefined): TaskEntry {
  const tools = typeof text === "string" && !isUnloaded(task) ? grantsIn(text) : undefined;
  return tools === undefined ? task : { ...task, tools };
}

interface Listed {
  readonly row: TaskRow;
  readonly tasks: readonly TaskEntry[];
}

/** A task's row and the tasks beside it, with what each binds as the page has the draft. */
export function useDraftedGrants({ row, tasks }: Listed): Listed {
  const { files } = useDraftState();
  const { published } = useWorkingTasks();
  const drafted = draftedGrants(tasks, files, published);
  const { name } = row.task;
  const task = drafted.find(each => each.name === name) ?? row.task;
  return { row: { ...row, task, callers: calledBy(drafted, name) }, tasks: drafted };
}
