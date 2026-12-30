import { calledBy, isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { reachedTasks } from "../../tasks/reached.js";
import { type Offered, taskOffered } from "../grant-tool/offered.js";

/**
 * The tasks that `task` can be granted to: every other that loads and whose file can be written. One that binds it
 * already does call it, and one that `task` reaches cannot, since the server refuses a binding that leads back.
 */
export function offeredFrom(task: string, tasks: readonly TaskEntry[]): Offered[] {
  const callers = new Set(calledBy(tasks, task));
  const reached = new Set(reachedTasks(tasks, task).map(({ name }) => name));
  return tasks
    .filter(each => each.name !== task && each.path !== undefined && !isUnloaded(each))
    .map(each => {
      if (callers.has(each.name)) {
        return { ...taskOffered(each), off: "Already calls it" };
      }
      return { ...taskOffered(each), ...(reached.has(each.name) && { off: "Would call itself" as const }) };
    });
}
