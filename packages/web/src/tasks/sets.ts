import type { Usage } from "./entries.js";

/** A task's short name: the last segment of its name, which is the whole name when it has one segment. */
export const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/** The name of each of `items`: its `short` one, or its `full` one where another of them has the same short one. */
export function namesApart<T>(items: readonly T[], short: (item: T) => string, full: (item: T) => string) {
  const names = items.map(short);
  return items.map((item, index) => {
    const name = short(item);
    return names.indexOf(name) === index && names.lastIndexOf(name) === index ? name : full(item);
  });
}

/** A task's set: its name without the last segment, or "" for a name with one segment, which is in no set. */
export const setOf = (name: string) => name.slice(0, Math.max(name.lastIndexOf("/"), 0));

/** Whether a task is in a set or one of its sub-sets; every task is in "", all tasks. */
export const inSet = (name: string, set: string) =>
  set === "" || setOf(name) === set || setOf(name).startsWith(set + "/");

/**
 * The order of two `/`-separated paths in a tree: segment by segment, so a path's children follow it before a sibling
 * whose name only starts with it, `a`, `a/b`, `a-b`.
 */
export function pathOrder(a: string, b: string) {
  const left = a.split("/");
  const right = b.split("/");
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const order = (left[index] ?? "").localeCompare(right[index] ?? "", "en");
    if (order !== 0) {
      return order;
    }
  }
  return left.length - right.length;
}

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
  return [...new Set(prefixes)].sort(pathOrder).map(set => ({
    set,
    leaf: shortName(set),
    depth: set.split("/").length,
    count: names.filter(name => inSet(name, set)).length,
  }));
}

/** The design's four tile colours. */
const tileColours = ["#8A4500", "#2E6B4F", "#4A525D", "#1F4FD1"] as const;

/** A stable hash of a name, FNV-1a over its UTF-16 code units, so a name gets the same colour on every load. */
function hash(name: string) {
  let value = 0x811c9dc5;
  for (let index = 0; index < name.length; index++) {
    value = Math.imul(value ^ name.charCodeAt(index), 0x01000193);
  }
  return value >>> 0;
}

/**
 * A set's tile: the first two letters of its last segment, the first in capitals, on a colour chosen by its top set's
 * name, so every set under one top set shares it and top sets beside each other mostly differ.
 */
export function setTile(set: string) {
  const leaf = shortName(set);
  return {
    monogram: leaf.charAt(0).toUpperCase() + leaf.slice(1, 2),
    colour: tileColours[hash(set.split("/")[0] ?? "") % tileColours.length] ?? tileColours[0],
  };
}

/**
 * Why the list is empty under the set and the filter: in a set, nothing in it matches; across all tasks only the unused
 * can be none, when every task is in use. Undefined when there is nothing more to say.
 */
export function emptyText(set: string, usage: Usage) {
  if (set !== "") {
    return "Nothing in " + set + " matches this filter.";
  }
  return usage === "unused" ? "Every task is in use by a workflow or another task." : undefined;
}

/**
 * What the tasks screens say when the tasks could not be read: the server's message, and when any tasks are shown, that
 * they may not be up to date.
 */
export const readFailure = (error: string, shown: boolean) =>
  "The tasks could not be read: " + error + (shown ? ". The tasks shown may not be up to date." : "");
