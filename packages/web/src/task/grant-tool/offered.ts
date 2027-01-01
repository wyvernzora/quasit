import type { SavedTask } from "@quasit/api/internal";

import { type EditedTool, linkToTask, targetKey } from "../../draft/task-values.js";
import { callersOf } from "../../saved/links.js";
import type { Members } from "../../saved/members.js";
import { kindText } from "../../tasks/entries.js";
import type { Linked } from "../../tasks/saved.js";
import { pathOrder, setOf, shortName } from "../../tasks/sets.js";

import type { NamedTool } from "./tools.js";

type Tasks = Members["tasks"];

/** What a target is listed under: a task's set, "" for a task in none, a connection, or the server itself. */
export type Origin = { readonly set: string } | { readonly connection: string } | { readonly builtIn: true };

/** One target of the picker: a task or a tool that a task may be granted, or why it may not. */
export interface Offered {
  /** Tells it from every other, and stays when it or another is renamed. */
  readonly id: string;
  readonly link: EditedTool["link"];
  /** Its full name as it is now. */
  readonly target: string;
  readonly origin: Origin;
  /** Its name under its set. */
  readonly title: string;
  /** Its name beside those of other sets, as the box of its grant has it. */
  readonly name: string;
  readonly line: string;
  readonly writes: boolean;
  readonly off?: "Already granted" | "Already calls it" | "Would call itself";
  /** Whether the server grants it only with a namespace pinned. */
  readonly namespaced?: true;
}

export function taskOffered(task: SavedTask): Offered {
  const { name, driver } = task;
  const link = linkToTask(task);
  return {
    ...{ id: targetKey(link), link, target: name, origin: { set: setOf(name) } },
    ...{ title: shortName(name), name: shortName(name), line: kindText(driver) + " task", writes: false },
  };
}

/** Whether a tool of the server's own requires a `namespace`, which it takes from the binding alone. */
const isNamespaced = ({ tool: { input }, target }: NamedTool) =>
  target.kind === "builtin" && Array.isArray(input.required) && input.required.includes("namespace");

function toolOffered(named: NamedTool): Offered {
  const { tool, name, target } = named;
  const link = { spelling: name, target };
  const writes = !tool.readOnly;
  const verb = writes ? "Writes" : "Reads";
  const common = { id: targetKey(link), link, target: name, name, writes };
  if (target.kind === "builtin") {
    const namespaced = isNamespaced(named) && { namespaced: true as const };
    return { ...common, origin: { builtIn: true }, title: name, line: verb + ", built in", ...namespaced };
  }
  const connection = name.slice(0, name.indexOf("/"));
  return { ...common, origin: { connection }, title: name.slice(connection.length + 1), line: verb };
}

/** The task and every task that reaches it by its calls and theirs. A set visits what is added meanwhile. */
function reaching(tasks: Tasks, taskId: string): ReadonlySet<string | undefined> {
  const ids = new Set([taskId]);
  for (const id of ids) {
    callersOf(tasks, id).forEach(caller => ids.add(caller.taskId));
  }
  return ids;
}

/** Every task but this one, by its name. */
export const othersThan = (taskId: string, tasks: Tasks) =>
  [...tasks.values()].filter(each => each.taskId !== taskId).sort((one, other) => pathOrder(one.name, other.name));

/**
 * What a task that is granted `granted` can be granted: every other task and each of `tools`. What it is granted is off,
 * and so is a task from which it is reached, since the server refuses a grant that leads back.
 */
export function offeredTo(
  taskId: string,
  granted: readonly EditedTool[],
  { tasks }: Linked,
  tools: readonly NamedTool[],
): Offered[] {
  const callers = reaching(tasks, taskId);
  const held = new Set(granted.map(({ link }) => targetKey(link)));
  return [...othersThan(taskId, tasks).map(taskOffered), ...tools.map(toolOffered)].map(each => {
    if (held.has(each.id)) {
      return { ...each, off: "Already granted" };
    }
    const { kind, id } = each.link.target;
    return kind === "task" && callers.has(id) ? { ...each, off: "Would call itself" } : each;
  });
}
