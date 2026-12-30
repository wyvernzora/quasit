import { pathOrder, shortName } from "../../tasks/sets.js";

import type { Offered, Origin } from "./offered.js";

/** One row of the picker's sets, which holds what is listed under its origin and, for a task set, its sub-sets'. */
export interface PickerSet {
  readonly origin: Origin;
  readonly key: string;
  /** Its name in full, which the filter matches. */
  readonly name: string;
  readonly leaf: string;
  readonly depth: number;
  /** A connection that did not answer, whose tools are not known. */
  readonly silent?: true;
}

/** A name for an origin that no other has: a task set's holds no colon. */
function keyOf(origin: Origin) {
  if ("set" in origin) {
    return "set:" + origin.set;
  }
  return "connection" in origin ? "connection:" + origin.connection : "builtIn";
}

function taskSet(set: string): PickerSet {
  const name = set || "unsorted";
  const origin = { set };
  return { origin, key: keyOf(origin), name, leaf: shortName(name), depth: set.split("/").length - 1 };
}

function connectionSet(connection: string, silent: boolean): PickerSet {
  const name = connection + "/";
  const origin = { connection };
  return { origin, key: keyOf(origin), name, leaf: name, depth: 0, ...(silent && { silent }) };
}

const builtInSet: PickerSet = {
  origin: { builtIn: true },
  key: keyOf({ builtIn: true }),
  name: "Built in",
  leaf: "Built in",
  depth: 0,
};

const prefixes = (set: string) => set.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/"));

/**
 * The sets of what is offered: each task's with every set above it, as a tree, then the tasks in none, then the
 * connections, those in `unreachable` too, then the server's own tools.
 */
export function pickerSets(offered: readonly Offered[], unreachable: readonly string[]): PickerSet[] {
  const origins = offered.map(({ origin }) => origin);
  const sets = [...new Set(origins.flatMap(origin => ("set" in origin ? prefixes(origin.set) : [])))];
  const answering = origins.flatMap(origin => ("connection" in origin ? [origin.connection] : []));
  const connections = [...new Set([...answering, ...unreachable])].sort(pathOrder);
  return [
    ...sets.filter(Boolean).sort(pathOrder).map(taskSet),
    ...(sets.includes("") ? [taskSet("")] : []),
    ...connections.map(name => connectionSet(name, unreachable.includes(name))),
    ...(origins.some(origin => "builtIn" in origin) ? [builtInSet] : []),
  ];
}

const holds = (set: PickerSet, key: string) => key === set.key || key.startsWith(set.key + "/");

/** What the picker shows: the set chosen by its key, none for everything, and what is typed into the filter. */
export interface View {
  readonly set: string | undefined;
  readonly query: string;
}

const matches = (text: string, query: string) => text.toLowerCase().includes(query.trim().toLowerCase());

/** What the filter leaves of what is offered: each whose full name or whose set's name it is part of. */
const filtered = (offered: readonly Offered[], sets: readonly PickerSet[], query: string) =>
  offered.filter(({ target, origin }) => {
    const own = sets.find(({ key }) => key === keyOf(origin));
    return matches(target, query) || matches(own?.name ?? "", query);
  });

/** The sets with how many each holds that the filter leaves, and how many it leaves of everything. */
export function countedSets(offered: readonly Offered[], sets: readonly PickerSet[], query: string) {
  const left = filtered(offered, sets, query);
  const count = (set: PickerSet) => left.filter(({ origin }) => holds(set, keyOf(origin))).length;
  return { all: left.length, counts: sets.map(set => ({ set, count: count(set) })) };
}

/** The sets in view with what the filter leaves directly in each; one that is left nothing only when it is silent. */
export function shownGroups(offered: readonly Offered[], sets: readonly PickerSet[], { set: chosen, query }: View) {
  const left = filtered(offered, sets, query);
  const within = sets.find(({ key }) => key === chosen);
  return sets
    .filter(({ key }) => within === undefined || holds(within, key))
    .map(set => ({ set, items: left.filter(({ origin }) => keyOf(origin) === set.key) }))
    .filter(({ set, items }) => items.length > 0 || (set.silent && matches(set.name, query)));
}

/** Why no group is shown. */
export const emptyText = (query: string) =>
  query.trim() === "" ? "Nothing left to grant." : "Nothing matches “" + query.trim() + "”.";
