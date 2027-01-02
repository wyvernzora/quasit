import { byName, setCounts, setText } from "../../tasks/sets.js";

import type { Offered, Origin } from "./offered.js";

/** One row of the picker's sets, which holds what is listed under its origin. */
export interface PickerSet {
  readonly origin: Origin;
  readonly key: string;
  /** What it is called, which the filter matches. */
  readonly name: string;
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

const taskSet = (set: string): PickerSet => ({ origin: { set }, key: keyOf({ set }), name: setText(set) });

function connectionSet(connection: string, silent: boolean): PickerSet {
  const origin = { connection };
  return { origin, key: keyOf(origin), name: connection + "/", ...(silent && { silent }) };
}

const builtInSet: PickerSet = { origin: { builtIn: true }, key: keyOf({ builtIn: true }), name: "Built in" };

/**
 * The sets of what is offered: those of its tasks, then the connections, those in `unreachable` too, then the server's
 * own tools.
 */
export function pickerSets(offered: readonly Offered[], unreachable: readonly string[]): PickerSet[] {
  const origins = offered.map(({ origin }) => origin);
  const sets = setCounts(origins.flatMap(origin => ("set" in origin ? [origin.set] : [])));
  const answering = origins.flatMap(origin => ("connection" in origin ? [origin.connection] : []));
  const connections = [...new Set([...answering, ...unreachable])].sort(byName);
  return [
    ...sets.map(({ set }) => taskSet(set)),
    ...connections.map(name => connectionSet(name, unreachable.includes(name))),
    ...(origins.some(origin => "builtIn" in origin) ? [builtInSet] : []),
  ];
}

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
  const count = (set: PickerSet) => left.filter(({ origin }) => keyOf(origin) === set.key).length;
  return { all: left.length, counts: sets.map(set => ({ set, count: count(set) })) };
}

/** The sets in view with what the filter leaves in each; one that is left nothing only when it is silent. */
export function shownGroups(offered: readonly Offered[], sets: readonly PickerSet[], { set: chosen, query }: View) {
  const left = filtered(offered, sets, query);
  const isThere = sets.some(({ key }) => key === chosen);
  return sets
    .filter(({ key }) => !isThere || key === chosen)
    .map(set => ({ set, items: left.filter(({ origin }) => keyOf(origin) === set.key) }))
    .filter(({ set, items }) => items.length > 0 || (set.silent && matches(set.name, query)));
}

/** Why no group is shown. */
export const emptyText = (query: string) =>
  query.trim() === "" ? "Nothing left to grant." : "Nothing matches “" + query.trim() + "”.";
