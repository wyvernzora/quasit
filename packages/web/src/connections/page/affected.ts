import { inNamespace } from "../entries.js";
import type { Workflow } from "../../settings/document.js";
import type { TaskEntry } from "../../tasks/entries.js";

/**
 * Whether the task `start`, or a task it reaches through its bindings, binds a tool of the connection `name`. Each task
 * is followed once, so bindings that loop back end.
 */
function reaches(tasks: ReadonlyMap<string, TaskEntry>, start: string, name: string) {
  const visited = new Set<string>();
  const queue = [start];
  for (let task = queue.shift(); task !== undefined; task = queue.shift()) {
    if (visited.has(task)) {
      continue;
    }
    visited.add(task);
    const targets = tasks.get(task)?.tools.map(tool => tool.target) ?? [];
    if (targets.some(target => inNamespace(target, name))) {
      return true;
    }
    queue.push(...targets.filter(target => tasks.has(target)));
  }
  return false;
}

/**
 * The workflows of the settings that a broken connection `name` affects, in the document's order, each with whether
 * it is on: "csat-digest (on), weekly (off)", or `undefined` with none.
 */
export function affectedText(workflows: readonly Workflow[], tasks: readonly TaskEntry[], name: string) {
  const byName = new Map(tasks.map(task => [task.name, task]));
  const affected = workflows
    .filter(workflow => reaches(byName, workflow.task, name))
    .map(workflow => workflow.name + (workflow.enabled ? " (on)" : " (off)"));
  return affected.length ? affected.join(", ") : undefined;
}
