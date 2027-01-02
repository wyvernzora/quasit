import { type SavedTool, targetKey } from "../../draft/task-values.js";
import { callersOf } from "../../saved/links.js";
import type { Members, NamedTask } from "../../saved/members.js";
import { kindText } from "../../tasks/entries.js";
import type { Linked } from "../../tasks/saved.js";
import { shortName } from "../../tasks/sets.js";

import { setOfTarget, type ToolSet } from "./sets.js";
import type { NamedTool } from "./tools.js";

type Tasks = Members["tasks"];

/** A task or a tool that a task may be granted, or why it may not. */
export interface Offered {
  /** Tells it from every other, and stays when it or another is renamed. */
  readonly id: string;
  readonly leadsTo: SavedTool["target"];
  /** Its full name as it is now. */
  readonly target: string;
  readonly set: ToolSet;
  /** Its name under its set. */
  readonly title: string;
  readonly line: string;
  readonly writes: boolean;
  readonly off?: "Would call itself";
  /** Whether the server grants it only with a namespace pinned. */
  readonly namespaced?: true;
}

function taskOffered(task: NamedTask, linked: Linked): Offered {
  const { taskId, name, driver } = task;
  const leadsTo = { kind: "task", id: taskId } as const;
  return {
    ...{ id: targetKey(leadsTo), leadsTo, target: name, set: setOfTarget(leadsTo, linked) },
    ...{ title: shortName(name), line: kindText(driver) + " task", writes: false },
  };
}

/** Whether a tool of the server's own requires a `namespace`, which it takes from the binding alone. */
const isNamespaced = ({ tool: { input }, target }: NamedTool) =>
  target.kind === "builtin" && Array.isArray(input.required) && input.required.includes("namespace");

function toolOffered(named: NamedTool, linked: Linked): Offered {
  const { tool, name, target } = named;
  const writes = !tool.readOnly;
  const verb = writes ? "Writes" : "Reads";
  const common = { id: targetKey(target), leadsTo: target, target: name, set: setOfTarget(target, linked), writes };
  if (target.kind === "builtin") {
    const namespaced = isNamespaced(named) && { namespaced: true as const };
    return { ...common, title: name, line: verb + ", built in", ...namespaced };
  }
  return { ...common, title: tool.name, line: verb };
}

/** The task and every task that reaches it by its calls and theirs. A set visits what is added meanwhile. */
function reaching(tasks: Tasks, taskId: string): ReadonlySet<string | undefined> {
  const ids = new Set([taskId]);
  for (const id of ids) {
    callersOf(tasks, id).forEach(caller => ids.add(caller.taskId));
  }
  return ids;
}

/**
 * What a task can be granted: every other task and each of `tools`. A task from which it is reached is off, since the
 * server refuses a grant that leads back.
 */
export function offeredTo(taskId: string, linked: Linked, tools: readonly NamedTool[]): Offered[] {
  const callers = reaching(linked.tasks, taskId);
  const others = [...linked.tasks.values()].filter(each => each.taskId !== taskId);
  const tasks = others.map((task): Offered => {
    const offered = taskOffered(task, linked);
    return callers.has(task.taskId) ? { ...offered, off: "Would call itself" } : offered;
  });
  return [...tasks, ...tools.map(tool => toolOffered(tool, linked))];
}
