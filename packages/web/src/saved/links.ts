import type { SavedTask } from "@quasit/api/internal";

import type { Members, NamedTask } from "./members.js";

type Tasks = Members["tasks"];
type Target = SavedTask["tools"][number]["target"];

const tasksWith = (tasks: Tasks, isSought: (target: Target) => boolean) =>
  [...tasks.values()].filter(({ tools }) => tools.some(({ target }) => isSought(target)));

export const callersOf = (tasks: Tasks, taskId: string) =>
  tasksWith(tasks, ({ kind, id }) => kind === "task" && id === taskId);

/** The tasks that call a tool of this connection, or this tool of it. */
export const usersOf = (tasks: Tasks, connectionId: string, tool?: string) =>
  tasksWith(
    tasks,
    target =>
      target.kind === "connection" && target.id === connectionId && (tool === undefined || target.tool === tool),
  );

/** The task and every task that it reaches by its calls and theirs, each once. A set visits what is added meanwhile. */
export function reachedFrom(tasks: Tasks, taskId: string): readonly NamedTask[] {
  const reached = new Set([taskId]);
  for (const id of reached) {
    for (const { target } of tasks.get(id)?.tools ?? []) {
      if (target.kind === "task") {
        reached.add(target.id);
      }
    }
  }
  return [...reached].flatMap(id => tasks.get(id) ?? []);
}
