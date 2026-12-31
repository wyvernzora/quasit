import type { Identity } from "../changes/protected.js";
import { type Discard, isDiscard, type Original, type SaveRequest } from "../commands/request.js";

import type { SavedCase, SavedMembers, SavedTask } from "./membership.js";
import type { ProposedDraft } from "./proposed.js";

/** Both sides of each member that is added, removed or saved in another version. */
function changedSides<Member extends { readonly id: string; readonly version: string }>(
  before: readonly Member[],
  after: readonly Member[],
) {
  const known = new Set(before.map(({ version }) => version));
  const kept = new Set(after.map(({ version }) => version).filter(version => known.has(version)));
  return [...before, ...after].filter(({ version }) => !kept.has(version));
}

const taskSides = ({ id, name }: SavedTask): Identity[] => [
  ["task", id],
  ["task name", name],
];

/** The owner too: what a case tests is its task. */
const caseSides = ({ id, taskId, name }: SavedCase): Identity[] => [
  ["case", id],
  ["case name", taskId, name],
  ["task", taskId],
];

const memberIdentity = (one: Original | Discard): Identity =>
  "caseId" in one ? ["case", one.caseId] : ["task", one.taskId];

/** A discard too, since what it names may be in neither set and so not among what changes. */
const namedIdentities = ({ versions, reads, absentNames, edits }: SaveRequest): Identity[] => [
  ...[...versions, ...reads, ...edits.filter(isDiscard)].map(memberIdentity),
  ...absentNames.map((name): Identity => ["task name", name]),
];

/** The owner of each case that is named, as it was seen, also where the case stays as it is. */
function namedOwners({ versions, reads, edits }: SaveRequest, { cases }: SavedMembers): Identity[] {
  const owners = new Map(cases.map(({ id, taskId }) => [id, taskId]));
  return [...versions, ...reads, ...edits.filter(isDiscard)].flatMap((one): Identity[] => {
    const owner = "caseId" in one ? owners.get(one.caseId) : undefined;
    return owner === undefined ? [] : [["task", owner]];
  });
}

/** The cases a removed task takes with it were all seen, so none may have come since. */
const removedInventories = ({ edits }: SaveRequest): Identity[] =>
  edits.flatMap(edit => ("cases" in edit ? [["case inventory", edit.taskId]] : []));

/** What was chosen by name, and whatever has the name. A name of a tool that is no task can become a task's. */
function selections({ tasks, cases }: ProposedDraft): Identity[] {
  const ids = new Map(Array.from(tasks, ([id, { name }]) => [name, id]));
  const tools = [...tasks.values()].flatMap(task => ("version" in task ? [] : task.tools));
  const fixtures = [...cases.values()].flatMap(one => ("version" in one ? [] : one.fixtures));
  return [...tools, ...fixtures]
    .flatMap(({ link }) => (link.select === undefined ? [] : [link.select]))
    .flatMap((name): Identity[] => {
      const id = ids.get(name);
      return [["task name", name], ...(id === undefined ? [] : [["task", id] as const])];
    });
}

interface Changes {
  readonly request: SaveRequest;
  readonly before: SavedMembers;
  readonly after: SavedMembers;
  readonly proposed: ProposedDraft;
}

/**
 * Everything the edits rest on, each identity once, whether or not the request lists it. No save after the request's
 * `draftSeq` may have touched any of it. Cases that others add to a task that stays are not among it.
 */
export function guardedIdentities({ request, before, after, proposed }: Changes): readonly Identity[] {
  const identities = [
    ...namedIdentities(request),
    ...namedOwners(request, before),
    ...changedSides(before.tasks, after.tasks).flatMap(taskSides),
    ...changedSides(before.cases, after.cases).flatMap(caseSides),
    ...removedInventories(request),
    ...selections(proposed),
  ];
  return [...new Map(identities.map(identity => [JSON.stringify(identity), identity])).values()];
}
