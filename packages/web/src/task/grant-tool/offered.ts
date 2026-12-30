import type { Tool } from "@quasit/api";

import type { ContractsAnswer } from "../../tasks/may-call.js";
import { isUnloaded, kindText, type TaskEntry } from "../../tasks/entries.js";
import { namesReaching } from "../../tasks/reached.js";
import { setOf, shortName } from "../../tasks/sets.js";

/** What a target is listed under: a task's set, "" for a task in none, a connection, or the server itself. */
export type Origin = { readonly set: string } | { readonly connection: string } | { readonly builtIn: true };

/** One target of the picker: a task or a tool that a task may be granted, or why it may not. */
export interface Offered {
  /** What a binding names it by: a task or a tool by its full name. */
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

export const taskOffered = ({ name, driver }: TaskEntry): Offered => ({
  target: name,
  origin: { set: setOf(name) },
  title: shortName(name),
  name: shortName(name),
  line: kindText(driver) + " task",
  writes: false,
});

/** Whether a tool of the server's own requires a `namespace`, which it takes from the binding alone. */
const isNamespaced = ({ kind, input }: Tool) =>
  kind === "host" && Array.isArray(input.required) && input.required.includes("namespace");

function toolOffered(tool: Tool): Offered {
  const { name, kind, readOnly } = tool;
  const verb = readOnly === true ? "Reads" : "Writes";
  const common = {
    target: name,
    name,
    writes: readOnly !== true,
    ...(isNamespaced(tool) && { namespaced: true as const }),
  };
  if (kind === "host") {
    return { ...common, origin: { builtIn: true }, title: name, line: verb + ", built in" };
  }
  const connection = name.slice(0, name.indexOf("/"));
  return { ...common, origin: { connection }, title: name.slice(connection.length + 1), line: verb };
}

/**
 * What `task` can be granted: every other task that loads, and every tool the contracts list. One among
 * `granted` is, and a task from which `task` is reached cannot be, since the server refuses a binding that leads back.
 */
export function offeredTo(
  task: string,
  tasks: readonly TaskEntry[],
  contracts: ContractsAnswer | undefined,
  granted: ReadonlySet<string>,
): Offered[] {
  const callers = namesReaching(tasks, task);
  const others = tasks.filter(each => each.name !== task && !isUnloaded(each)).map(taskOffered);
  const tools = (contracts?.tools ?? []).filter(({ kind }) => kind !== "task");
  return [...others, ...tools.map(toolOffered)].map(each => {
    if (granted.has(each.target)) {
      return { ...each, off: "Already granted" };
    }
    return callers.has(each.target) ? { ...each, off: "Would call itself" } : each;
  });
}
