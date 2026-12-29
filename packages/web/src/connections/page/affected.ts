import type { Workflow } from "../../settings/document.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { reachedTasks } from "../../tasks/reached.js";
import { inNamespace } from "../entries.js";

/** Whether the task `start`, or a task it reaches through its bindings, binds a tool of the connection `name`. */
const reaches = (tasks: readonly TaskEntry[], start: string, name: string) =>
  reachedTasks(tasks, start).some(task => task.tools.some(({ target }) => inNamespace(target, name)));

/**
 * The workflows of the settings that a broken connection `name` affects, in the document's order, each with whether
 * it is on: "csat-digest (on), weekly (off)", or `undefined` with none.
 */
export function affectedText(workflows: readonly Workflow[], tasks: readonly TaskEntry[], name: string) {
  const affected = workflows
    .filter(workflow => reaches(tasks, workflow.task, name))
    .map(workflow => workflow.name + (workflow.enabled ? " (on)" : " (off)"));
  return affected.length ? affected.join(", ") : undefined;
}
