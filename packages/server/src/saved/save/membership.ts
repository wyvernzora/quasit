import { createHash } from "node:crypto";

import type { Digest, ObjectId, VersionId } from "../identity/ids.js";
import type { Named } from "../link/members.js";

import { encodeFields } from "./fields.js";

/** A task as its set has it. The digest is `taskDigest`. */
export interface SavedTask extends Named {
  readonly version: VersionId;
  readonly digest: Digest;
}

export interface SavedCase {
  readonly id: string;
  /** The task that owns it, within which its name is unique. */
  readonly taskId: ObjectId;
  readonly name: string;
  readonly version: VersionId;
  readonly digest: Digest;
}

/** Every task and case that is saved together, in any order. */
export interface SavedMembers {
  readonly tasks: readonly SavedTask[];
  readonly cases: readonly SavedCase[];
}

/** By the bytes of the IDs in UTF-8, which no locale and no version of Unicode changes. */
export const sortedById = <Member extends { readonly id: string }>(members: readonly Member[]) =>
  members.toSorted((one, other) => Buffer.compare(Buffer.from(one.id), Buffer.from(other.id)));

/** Of the tasks and then the cases, each sorted by ID. Every member has as many fields, so none can pass for two. */
export function membershipDigest({ tasks, cases }: SavedMembers) {
  const fields = [
    ...sortedById(tasks).flatMap(({ id, version, name, digest }) => ["task", id, version, name, "", digest]),
    ...sortedById(cases).flatMap(({ id, version, name, taskId, digest }) => [
      "case",
      id,
      version,
      name,
      taskId,
      digest,
    ]),
  ];
  return createHash("sha256")
    .update(encodeFields(["quasit saved membership 1", ...fields]))
    .digest("hex") as Digest;
}
