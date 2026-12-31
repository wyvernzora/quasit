import type { ExplicitScope, SaveScope } from "../../../src/saved/check/queue.js";
import type { CaseReport, TaskReport } from "../../../src/saved/check/result.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import type { Digest } from "../../../src/saved/identity/ids.js";
import { membershipDigest } from "../../../src/saved/save/membership.js";

import { id, version } from "./saving.js";

const digest = "0".repeat(64) as Digest;

/** The tasks `a` and `b`, each with a case of its own. */
export function subjectParts(scope: SaveScope | ExplicitScope): CheckSubject {
  const tasks = ["a", "b"].map(name => ({
    id: id(name),
    name: `task ${name}`,
    version: version(`${name}-v1`),
    digest,
    driver: "typescript",
    abi: "typescript-1",
    product: digest,
  }));
  const cases = tasks.map(task => ({
    id: `case of ${task.id}`,
    taskId: task.id,
    name: "one",
    version: version(`case-${task.id}-v1`),
    digest,
  }));
  const members = { tasks, cases };
  return {
    ...members,
    attemptId: "attempt",
    snapshotId: "s1",
    contextId: "x1",
    scope,
    membershipDigest: membershipDigest(members),
  };
}

export const cleanTask = (name: string): TaskReport => ({
  taskId: id(name),
  isLocalComplete: true,
  blockedBy: [],
  unresolved: [],
  findings: [],
  omitted: 0,
});

export const cleanCase = (name: string): CaseReport => ({ caseId: `case of ${name}`, findings: [], omitted: 0 });
