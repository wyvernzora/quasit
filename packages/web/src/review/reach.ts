import type { Workflow } from "../settings/document.js";
import type { TaskEntry } from "../tasks/entries.js";
import { reachedTasks } from "../tasks/reached.js";

import type { Owned } from "./owners.js";

/**
 * The workflows a publish makes the live version for, by name in the settings' order: those whose task, or a task it
 * reaches through bindings, owns a changed path, switched off or not. A workflow that only polls such a task is not
 * one: what it starts does not change. None are known without all the tasks.
 */
export function reachedWorkflows(
  workflows: readonly Workflow[],
  tasks: readonly TaskEntry[] | undefined,
  owned: readonly Owned[],
) {
  if (tasks === undefined) {
    return undefined;
  }
  const changed = new Set(owned.flatMap(({ task }) => task ?? []));
  return workflows
    .filter(({ task }) => reachedTasks(tasks, task).some(({ name }) => changed.has(name)))
    .map(({ name }) => name);
}

/** The Publish panel's sentence of what a publish reaches, or that it is not known. */
export function reachText(workflows: readonly string[] | undefined) {
  if (workflows === undefined) {
    return "What every task calls is not known, so the workflows this reaches are not named.";
  }
  return workflows.length > 0
    ? "Publishing makes this the live version for " + workflows.join(", ") + ", at once."
    : "No workflow runs these tasks yet.";
}
