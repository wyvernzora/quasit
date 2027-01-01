import type { ExplicitScope, SaveScope, TestScope } from "../../../src/saved/check/queue.js";
import type { CaseReport, TaskReport, UnresolvedEdge } from "../../../src/saved/check/result.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import type { Digest } from "../../../src/saved/identity/ids.js";
import { membershipDigest } from "../../../src/saved/save/membership.js";

import { id, version } from "./saving.js";

const digest = "0".repeat(64) as Digest;

/** A test of a task, or of one case of it, always with the same permissions and answers. */
export const testOf = (root: string, caseId?: string): TestScope => ({
  ...{ kind: "test", root: id(root), ...(caseId !== undefined && { caseId }) },
  test: { permissions: "1".repeat(64) as Digest, fixtures: "2".repeat(64) as Digest },
});

/** What each task calls, by its name. */
export type Calls = Readonly<Record<string, readonly string[] | null>>;

/** Tasks that call each other so, two that call nothing if nothing is said, each with a case of its own. */
export function subjectParts(scope: SaveScope | ExplicitScope, calls: Calls = { a: [], b: [] }): CheckSubject {
  const tasks = Object.entries(calls).map(([name, called]) => ({
    id: id(name),
    name: `task ${name}`,
    version: version(`${name}-v1`),
    digest,
    driver: "typescript",
    abi: "typescript-1",
    product: digest,
    calls: called?.map(id) ?? null,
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

/** A tool that nobody could ask while checking. */
export const unasked: UnresolvedEdge = {
  alias: "send",
  connection: id("c1"),
  tool: "send",
  contract: digest,
  basis: "pinned",
};
