import type { Identity } from "../changes/protected.js";
import { isDiscard, type SaveRequest } from "../commands/request.js";
import type { ObjectId } from "../identity/ids.js";

import type { SavedCase, SavedMembers, SavedTask } from "./membership.js";

/** Both sides of each member that is added, removed or saved in another version. */
function changedSides<Member extends { readonly id: string; readonly version: string }>(
  before: readonly Member[],
  after: readonly Member[],
) {
  const known = new Set(before.map(({ version }) => version));
  const kept = new Set(after.map(({ version }) => version).filter(version => known.has(version)));
  return [...before, ...after].filter(({ version }) => !kept.has(version));
}

const taskSide = ({ id }: SavedTask): Identity => ["task", id];

/** The owner too: what a case tests is its task. */
const caseSides = ({ id, taskId, name }: SavedCase): Identity[] => [
  ["case", id],
  ["case name", taskId, name],
  ["task", taskId],
];

const memberIdentity = (one: { readonly caseId: string } | { readonly taskId: ObjectId }): Identity =>
  "caseId" in one ? ["case", one.caseId] : ["task", one.taskId];

/** A discard too, since what it names may be in neither set and so not among what changes. */
const namedIdentities = ({ versions, edits }: SaveRequest): Identity[] =>
  [...versions, ...edits.filter(isDiscard)].map(memberIdentity);

/** The tasks and cases whose text a request gives. */
export const editedIdentities = ({ edits }: SaveRequest): Identity[] =>
  edits.filter(edit => edit.op === "editTask" || edit.op === "replace" || edit.op === "editCase").map(memberIdentity);

/** The owner of each case that is named, as it was seen, also where the case stays as it is. */
function namedOwners({ versions, edits }: SaveRequest, { cases }: SavedMembers): Identity[] {
  const owners = new Map(cases.map(({ id, taskId }) => [id, taskId]));
  return [...versions, ...edits.filter(isDiscard)].flatMap((one): Identity[] => {
    const owner = "caseId" in one ? owners.get(one.caseId) : undefined;
    return owner === undefined ? [] : [["task", owner]];
  });
}

/** The cases a removed task takes with it were all seen, so none may have come since. */
const removedInventories = ({ edits }: SaveRequest): Identity[] =>
  edits.flatMap(edit => ("cases" in edit ? [["case inventory", edit.taskId]] : []));

interface Changes {
  readonly request: SaveRequest;
  readonly before: SavedMembers;
  readonly after: SavedMembers;
}

/**
 * Everything the edits rest on, each identity once, whether or not the request lists it. No save after the request's
 * `draftSeq` may have touched any of it. Cases that others add to a task that stays are not among it.
 */
export function guardedIdentities({ request, before, after }: Changes): readonly Identity[] {
  const identities = [
    ...namedIdentities(request),
    ...namedOwners(request, before),
    ...changedSides(before.tasks, after.tasks).map(taskSide),
    ...changedSides(before.cases, after.cases).flatMap(caseSides),
    ...removedInventories(request),
  ];
  return [...new Map(identities.map(identity => [JSON.stringify(identity), identity])).values()];
}
