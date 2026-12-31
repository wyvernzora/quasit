import { codes, QuasitError } from "@quasit/core";

import type { Digest, ObjectId } from "../identity/ids.js";
import { membershipDigest, type SavedCase, type SavedTask } from "../save/membership.js";

import type { CheckExecution } from "./queue.js";

/** A task of the snapshot, and what its version was prepared to. */
export interface SubjectTask extends SavedTask {
  readonly driver: string;
  readonly abi: string;
  /** Of the product, or null for a version that has none. */
  readonly product: Digest | null;
  /**
   * The tasks that its bindings lead to, by the links that are stored with the version, also those that the snapshot
   * does not have. The server reads them itself, from bytes that it compares with the digest. Null if it cannot, or has not yet.
   */
  readonly calls: readonly ObjectId[] | null;
}

/**
 * Exactly what one run of the checker is of: one attempt at one scope of one snapshot in one context. A result is of
 * this and of nothing else. Who asked, and for how long the snapshot is kept for them, is no part of it.
 */
export interface CheckSubject extends CheckExecution {
  /** The one that is stored with the snapshot. */
  readonly membershipDigest: Digest;
  /** Every task and case of the snapshot, also those that the scope leaves out. */
  readonly tasks: readonly SubjectTask[];
  readonly cases: readonly SavedCase[];
}

function refuseScope({ scope, tasks, cases }: CheckSubject) {
  if (scope.kind !== "test") {
    return;
  }
  const { root, caseId } = scope;
  if (!tasks.some(({ id }) => id === root)) {
    throw new QuasitError(codes.invalid, "The task to test is not in the snapshot");
  }
  if (caseId !== undefined && !cases.some(({ id, taskId }) => id === caseId && taskId === root)) {
    throw new QuasitError(codes.invalid, "The case to test is not one of the task's in the snapshot");
  }
}

/**
 * The subject of a check, whose lists its caller can no longer change. Rejects members that are not those the snapshot
 * was stored with, and a test of a task or a case that the snapshot does not have.
 */
export function subjectOf(parts: CheckSubject): CheckSubject {
  if (membershipDigest(parts) !== parts.membershipDigest) {
    throw new QuasitError(codes.internal, "The members are not those of the snapshot");
  }
  refuseScope(parts);
  return structuredClone(parts);
}
