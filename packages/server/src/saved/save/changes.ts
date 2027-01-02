import type { Identity } from "../changes/protected.js";
import type { ObjectId, VersionId } from "../identity/ids.js";

import type { SavedCase, SavedMembers, SavedTask } from "./membership.js";

interface Difference<Member> {
  /** The members that are new or have another version, as they are now. */
  readonly saved: readonly Member[];
  /** The members that have another version now or none, as they were, and those that were edited to what they are. */
  readonly replaced: readonly Member[];
  readonly removed: readonly Member[];
}

/** What one draft has changed of the one before. */
export interface DraftDifference {
  readonly tasks: Difference<SavedTask>;
  readonly cases: Difference<SavedCase>;
}

function difference<Member extends { readonly id: string; readonly version: VersionId }>(
  before: readonly Member[],
  after: readonly Member[],
  edited: ReadonlySet<string>,
): Difference<Member> {
  const earlier = new Map(before.map(({ id, version }) => [id, version]));
  const later = new Map(after.map(({ id, version }) => [id, version]));
  return {
    saved: after.filter(({ id, version }) => earlier.get(id) !== version),
    replaced: before.filter(({ id, version }) => later.get(id) !== version || edited.has(id)),
    removed: before.filter(({ id }) => !later.has(id)),
  };
}

export function draftDifference(
  before: SavedMembers,
  after: SavedMembers,
  edited: readonly Identity[] = [],
): DraftDifference {
  const idsOf = (kind: Identity[0]) => new Set(edited.flatMap(([of, id]) => (of === kind ? [id] : [])));
  return {
    tasks: difference(before.tasks, after.tasks, idsOf("task")),
    cases: difference(before.cases, after.cases, idsOf("case")),
  };
}

type Holder = readonly [name: Identity, id: string];

const caseHolder = ({ id, taskId, name }: SavedCase): Holder => [["case name", taskId, name], id];

/** The names that something else has now, or nothing, or nothing had. */
function movedNames(replaced: readonly Holder[], saved: readonly Holder[]): Identity[] {
  const textOf = ([name, id]: Holder) => JSON.stringify([name, id]);
  const before = new Set(replaced.map(textOf));
  const after = new Set(saved.map(textOf));
  return [
    ...replaced.filter(holder => !after.has(textOf(holder))),
    ...saved.filter(holder => !before.has(textOf(holder))),
  ].map(([name]) => name);
}

/**
 * Everything that a save touches, each identity once. A case touches the inventory of the task that has it and of the
 * one that had it, and neither task itself. An edit of a task alone does not touch its inventory.
 */
export function touchedIdentities({ tasks, cases }: DraftDifference): readonly Identity[] {
  const taskSides = [...tasks.replaced, ...tasks.saved];
  const caseSides = [...cases.replaced, ...cases.saved];
  const identities: Identity[] = [
    ...taskSides.map(({ id }): Identity => ["task", id]),
    ...caseSides.map(({ id }): Identity => ["case", id]),
    ...movedNames(cases.replaced.map(caseHolder), cases.saved.map(caseHolder)),
    ...caseSides.map(({ taskId }): Identity => ["case inventory", taskId]),
  ];
  return [...new Map(identities.map(identity => [JSON.stringify(identity), identity])).values()];
}

/** The tasks that changed, and those of which a case did, before the save and after it. */
export function affectedTasks({ tasks, cases }: DraftDifference): readonly ObjectId[] {
  const own = [...tasks.replaced, ...tasks.saved].map(({ id }) => id);
  const owners = [...cases.replaced, ...cases.saved].map(({ taskId }) => taskId);
  return [...new Set([...own, ...owners])].sort();
}
