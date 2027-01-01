import { createHash } from "node:crypto";

import { encodeJson } from "../../../durable/encode-json.js";
import type { Queryable } from "../../../store/queryable.js";
import { type MemberRows, namedCases } from "../../../store/saved/validation/membership.js";
import type { Digest } from "../../identity/ids.js";
import type { CheckGrant } from "../grant.js";
import type { CheckExecution, CheckRequest } from "../queue.js";
import { storedCalls } from "../read/selection.js";
import type { Scoped } from "../scope.js";
import { type CheckSubject, subjectOf } from "../subject.js";

const maxTextBytes = 64 * 1024 * 1024;

/** What only the content of the members says. It never changes, while the rows also say what was prepared by now. */
export interface MemberContents {
  readonly calls: Awaited<ReturnType<typeof storedCalls>>;
  readonly cases: CheckSubject["cases"];
}

/** What there is to grant before any content is read. It is no subject to check. */
export const unreadSubject = (
  execution: CheckExecution,
  { membershipDigest, tasks, cases }: MemberRows,
): CheckSubject => ({
  ...execution,
  membershipDigest,
  tasks: tasks.map(task => ({ ...task, calls: null })),
  cases: cases.map(({ id, taskId, version, digest }) => ({ id, taskId, version, digest, name: "" })),
});

/** It reads the versions of all members of what was granted, which has no place in a decision. */
export const memberContents = async (
  db: Queryable,
  grant: CheckGrant,
  { cases }: MemberRows,
): Promise<MemberContents> => ({
  calls: await storedCalls(db, grant),
  cases: await namedCases(db, cases),
});

export const membersOf = (
  { tasks }: MemberRows,
  { calls, cases }: MemberContents,
): Pick<CheckSubject, "tasks" | "cases"> => ({
  tasks: tasks.map(task => ({ ...task, calls: calls.get(task.id) ?? null })),
  cases,
});

/** What one run was started on: the subject for the checker, and what a decision compares it by. */
export interface PreparedRun {
  /** Frozen, so that it stays what its digest is of. */
  readonly subject: CheckSubject;
  readonly rows: MemberRows;
  readonly requestKey: Digest;
  readonly subjectDigest: Digest;
}

export const digestOf = (text: string) => createHash("sha256").update(text).digest("hex") as Digest;

/**
 * Two attempts at one draft have the same key whatever tasks they cover, since only one of them can count. What a test
 * may do is in the context that the ID is of.
 */
export function keyOf({ snapshotId, contextId, scope }: CheckRequest<Scoped["scope"]>) {
  const selected = scope.kind === "test" ? [scope.root, scope.caseId ?? null] : [];
  const what = scope.kind === "save" ? [String(scope.draft)] : selected;
  return digestOf(JSON.stringify(["quasit saved check", snapshotId, contextId, scope.kind, ...what]));
}

/**
 * One digest of the whole subject. Its context ID stands for the context, with the rules of a test. Stored evidence
 * repeats the digest, so that another way to make it, or to make a key, would leave that evidence unreadable.
 */
export function digestOfSubject({ scope, tasks, cases, ...subject }: CheckSubject) {
  const { attemptId, snapshotId, contextId, membershipDigest } = subject;
  const covered = scope.kind === "save" && scope.coverage !== "all" ? scope.coverage : null;
  const text = encodeJson(
    [
      ["quasit saved check subject", attemptId, keyOf({ snapshotId, contextId, scope }), membershipDigest],
      covered && [[...covered.changed], [...covered.callers]],
      tasks.map(({ id, name, version, digest, driver, abi, product, calls }) => [
        ...[id, name, version, digest, driver, abi],
        product,
        calls && [...calls],
      ]),
      cases.map(({ id, taskId, name, version, digest }) => [id, taskId, name, version, digest]),
    ],
    maxTextBytes,
  );
  return digestOf(text);
}

function freeze<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export function preparedRun(execution: CheckExecution, rows: MemberRows, contents: MemberContents): PreparedRun {
  const { membershipDigest } = rows;
  const subject = freeze(subjectOf({ ...execution, membershipDigest, ...membersOf(rows, contents) }));
  return { subject, rows, requestKey: keyOf(execution), subjectDigest: digestOfSubject(subject) };
}
