import type { ObjectId } from "../identity/ids.js";
import { sortedById } from "../save/membership.js";

import type { ReviewScope, SaveScope, TestedMembers } from "./queue.js";
import type { CheckSubject, SubjectTask } from "./subject.js";

/** Members of a snapshot, and which of them to look at. */
export interface Scoped extends Pick<CheckSubject, "tasks" | "cases"> {
  readonly scope: SaveScope | TestedMembers | ReviewScope;
}

/** Every one of these tasks that `roots` lead to, themselves included, and whether the calls of one are not known. */
export function reached(roots: readonly ObjectId[], tasks: readonly SubjectTask[]) {
  const callsOf = new Map(tasks.map(({ id, calls }) => [id, calls]));
  const found = new Set(roots.filter(id => callsOf.has(id)));
  let isKnown = true;
  // A set also visits what is added to it meanwhile, each once, so a cycle ends.
  for (const id of found) {
    const calls = callsOf.get(id);
    isKnown &&= Array.isArray(calls);
    calls?.filter(called => callsOf.has(called)).forEach(called => found.add(called));
  }
  return { found, isKnown };
}

function rootsOf(scope: Scoped["scope"]): readonly ObjectId[] | "all" {
  switch (scope.kind) {
    case "review":
      return "all";
    case "test":
      return [scope.root];
    case "save":
      return scope.coverage === "all" ? "all" : [...scope.coverage.changed, ...scope.coverage.callers];
  }
}

/**
 * The tasks that a report on the scope has to have, by ID, whatever the order of the subject: those that were asked for
 * and all that they reach. A save can ask for tasks that are gone. It covers all where a link that it needs cannot be read.
 */
export function requiredTasks({ scope, tasks }: Scoped): readonly ObjectId[] {
  const all = sortedById(tasks).map(({ id }) => id);
  const roots = rootsOf(scope);
  if (roots === "all") {
    return all;
  }
  const { found, isKnown } = reached(roots, tasks);
  return scope.kind === "save" && !isKnown ? all : all.filter(id => found.has(id));
}

/** By ID too. */
export function requiredCases({ scope, cases }: Scoped): readonly string[] {
  if (scope.kind === "review") {
    return sortedById(cases).map(({ id }) => id);
  }
  return scope.kind === "test" && scope.caseId !== undefined ? [scope.caseId] : [];
}
