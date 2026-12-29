import { directoryOf } from "../tasks/directory.js";
import type { TasksAnswer } from "../tasks/entries.js";

/**
 * Why no test of the task `name` can start from a run, its page having no test panel: the working state's `tasks` name
 * it among those that do not load, or not at all. None while it loads, and until the tasks are read.
 */
export function testRefusal(name: string, tasks: TasksAnswer | undefined) {
  if (tasks === undefined || tasks.tasks.some(task => task.name === name)) {
    return undefined;
  }
  return tasks.unloaded.some(({ path }) => path === directoryOf(name))
    ? "This run's task does not load now, so it cannot be tested."
    : "The workspace has no task named " + name + " now, so it cannot be tested.";
}
