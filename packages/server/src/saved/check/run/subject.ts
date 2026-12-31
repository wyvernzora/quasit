import { createHash } from "node:crypto";

import { encodeJson } from "../../../durable/encode-json.js";
import type { MemberRows } from "../../../store/saved/validation/membership.js";
import type { Digest } from "../../identity/ids.js";
import type { SavedCase } from "../../save/membership.js";
import type { CheckExecution, CheckRequest } from "../queue.js";
import { type CheckSubject, subjectOf } from "../subject.js";

const maxTextBytes = 64 * 1024 * 1024;

/** What one run was started on: the subject for the checker, and what a decision compares it by. */
export interface PreparedRun {
  readonly subject: CheckSubject;
  readonly rows: MemberRows;
  readonly requestKey: Digest;
  readonly subjectDigest: Digest;
}

const digestOf = (text: string) => createHash("sha256").update(text).digest("hex") as Digest;

/** Two attempts at one draft have the same key whatever tasks they cover, since only one of them can count. */
function keyOf({ snapshotId, contextId, scope }: CheckRequest) {
  const selected = scope.kind === "test" ? [scope.root, scope.caseId ?? null] : [];
  const what = scope.kind === "save" ? [String(scope.draft)] : selected;
  return digestOf(JSON.stringify(["quasit saved check", snapshotId, contextId, scope.kind, ...what]));
}

function digestOfSubject({ scope, tasks, cases, ...subject }: CheckSubject) {
  const { attemptId, snapshotId, contextId, membershipDigest } = subject;
  const covered = scope.kind === "save" && scope.coverage !== "all" ? scope.coverage : null;
  const text = encodeJson(
    [
      ["quasit saved check subject", attemptId, keyOf({ snapshotId, contextId, scope }), membershipDigest],
      covered && [[...covered.changed], [...covered.callers]],
      tasks.map(({ id, name, version, digest, driver, abi, product }) => [
        ...[id, name, version, digest, driver, abi],
        product,
      ]),
      cases.map(({ id, taskId, name, version, digest }) => [id, taskId, name, version, digest]),
    ],
    maxTextBytes,
  );
  return digestOf(text);
}

export function preparedRun(execution: CheckExecution, rows: MemberRows, cases: readonly SavedCase[]): PreparedRun {
  const { membershipDigest, tasks } = rows;
  const subject = subjectOf({ ...execution, membershipDigest, tasks, cases });
  return { subject, rows, requestKey: keyOf(execution), subjectDigest: digestOfSubject(subject) };
}
