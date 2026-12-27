import type { Usage } from "./tasks.js";

/** A task's short name: the last segment of its name, which is the whole name when it has one segment. */
export const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/** A task's set: its name without the last segment, or "" for a name with one segment, which is in no set. */
export const setOf = (name: string) => name.slice(0, Math.max(name.lastIndexOf("/"), 0));

/** Whether a task is in a set or one of its sub-sets; every task is in "", all tasks. */
export const inSet = (name: string, set: string) =>
  set === "" || setOf(name) === set || setOf(name).startsWith(set + "/");

/** A set of the tree: its path, its last segment, how deep it sits, and how many tasks it and its sub-sets hold. */
export interface TaskSet {
  readonly set: string;
  readonly leaf: string;
  readonly depth: number;
  readonly count: number;
}

/** The sets the tasks' names make, every prefix of each task's set, in order, each with its count. */
export function taskSets(names: readonly string[]): TaskSet[] {
  const sets = names.map(setOf).filter(set => set !== "");
  const prefixes = sets.flatMap(set => set.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/")));
  return [...new Set(prefixes)].sort().map(set => ({
    set,
    leaf: shortName(set),
    depth: set.split("/").length,
    count: names.filter(name => inSet(name, set)).length,
  }));
}

/** The colours of the top sets the console's design names; every other set's tile is grey. */
const tileColours: Readonly<Record<string, string>> = { helpdesk: "#1F4FD1", reporting: "#2E6B4F", ops: "#8A4500" };

/** A set's tile: the first two letters of its last segment, the first in capitals, on its top set's colour. */
export function setTile(set: string) {
  const leaf = shortName(set);
  return {
    monogram: leaf.charAt(0).toUpperCase() + leaf.slice(1, 2),
    colour: tileColours[set.split("/")[0] ?? ""] ?? "#4A525D",
  };
}

/**
 * Why the list is empty under the set and the filter: in a set, nothing in it matches; across all tasks only the unused
 * can be none, when every task is in use. Undefined when there is nothing more to say.
 */
export function emptyText(set: string, usage: Usage) {
  if (set !== "") return "Nothing in " + set + " matches this filter.";
  return usage === "unused" ? "Every task is in use by a workflow or another task." : undefined;
}
