import { isDeepStrictEqual } from "node:util";

import { codes, QuasitError } from "@quasit/core";

/** IDs and digests are opaque and compared as text. */
export interface TaskMember {
  readonly id: string;
  readonly name: string;
  readonly digest: string;
}

export interface CaseMember {
  readonly id: string;
  /** The task that owns it, within which its name is unique. */
  readonly taskId: string;
  readonly name: string;
  readonly digest: string;
}

/** Every task and case of one snapshot. */
export interface Membership {
  readonly tasks: readonly TaskMember[];
  readonly cases: readonly CaseMember[];
}

/**
 * Something a save can touch. A name stands for whatever has it, nothing included, and an inventory for all the cases
 * a task has, none included. Every save that adds, removes, moves or edits a case of a task touches the task's
 * inventory. An edit of the task itself does not.
 */
export type Identity =
  | readonly [kind: "task", id: string]
  | readonly [kind: "task name", name: string]
  | readonly [kind: "case", id: string]
  | readonly [kind: "case name", taskId: string, name: string]
  | readonly [kind: "case inventory", taskId: string];

/** The one or two sides of each member that was added, changed or removed, as `fields` tells. */
function changes<Member extends { readonly id: string }>(
  live: readonly Member[],
  candidate: readonly Member[],
  fields: (member: Member) => readonly string[],
) {
  const before = new Map(live.map(member => [member.id, member]));
  const after = new Map(candidate.map(member => [member.id, member]));
  if (before.size !== live.length || after.size !== candidate.length) {
    throw new QuasitError(codes.invalid, "Two members of a snapshot have the same ID");
  }
  return [...new Set([...before.keys(), ...after.keys()])]
    .map(id => [before.get(id), after.get(id)].filter(member => member !== undefined))
    .filter(([one, other]) => !one || !other || !isDeepStrictEqual(fields(one), fields(other)));
}

const taskIdentities = ({ id, name }: TaskMember): Identity[] => [
  ["task", id],
  ["task name", name],
  ["case inventory", id],
];

const caseIdentities = ({ id, taskId, name }: CaseMember): Identity[] => [
  ["case", id],
  ["case name", taskId, name],
  ["case inventory", taskId],
];

/** Both owners of a case that moved. An owner that stays is not touched by its case. */
function movedBetween(sides: readonly CaseMember[]): Identity[] {
  const owners = new Set(sides.map(({ taskId }) => taskId));
  return owners.size > 1 ? [...owners].map(id => ["task", id]) : [];
}

/**
 * What a review of `candidate` against `live` rests on, each identity once: all that differs between them, under its
 * old and its new name, and `reads`, whatever else the review looked at, found or not. A later save to any of these is
 * a conflict, even one that is undone again, so comparing the snapshots at the end cannot stand in for it. A case that
 * was edited, added or removed does not protect its task, so a task whose case the review ran or showed belongs in
 * `reads`.
 */
export function protectedIdentities(
  live: Membership,
  candidate: Membership,
  reads: readonly Identity[],
): readonly Identity[] {
  const tasks = changes(live.tasks, candidate.tasks, ({ name, digest }) => [name, digest]);
  const cases = changes(live.cases, candidate.cases, ({ taskId, name, digest }) => [taskId, name, digest]);
  const identities = [
    ...tasks.flat().flatMap(taskIdentities),
    ...cases.flat().flatMap(caseIdentities),
    ...cases.flatMap(movedBetween),
    ...reads,
  ];
  return [...new Map(identities.map(identity => [JSON.stringify(identity), identity])).values()];
}
