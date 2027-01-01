import { codes, type Json, QuasitError } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { ObjectId, VersionId } from "../identity/ids.js";

import type { DraftDifference } from "./changes.js";
import type { SavedDiagnostic } from "./diagnostic.js";

const maxResultBytes = 16 * 1024 * 1024;

/** A task or a case under the version that the save gave it, which can be one that Live has. */
export interface SavedTaskVersion {
  readonly taskId: ObjectId;
  readonly versionId: VersionId;
  readonly name: string;
}

export interface SavedCaseVersion {
  readonly caseId: string;
  readonly versionId: VersionId;
  readonly taskId: ObjectId;
  readonly name: string;
}

/**
 * What one save did. It is kept in the receipt, so every retry gets the same, whatever was saved since. The draft and
 * the versions it names can be gone by then. It has nothing of what was written but the names.
 */
export interface SaveResult {
  /** Change it whenever the form of a result changes, and go on to read the forms before it. */
  readonly form: 1;
  /** The draft as the save left it, also where the save changed nothing. */
  readonly draftId: string;
  /** Only what the save changed. */
  readonly tasks: readonly SavedTaskVersion[];
  readonly cases: readonly SavedCaseVersion[];
  readonly removedTasks: readonly ObjectId[];
  readonly removedCases: readonly string[];
  /** What the author still has to correct in the new versions. */
  readonly diagnostics: readonly SavedDiagnostic[];
  /** How many more there are of tasks and cases that have too many to tell. */
  readonly omittedDiagnostics: number;
}

export const saveResult = (
  draftId: string,
  { tasks, cases }: DraftDifference,
  { diagnostics, omittedDiagnostics }: Pick<SaveResult, "diagnostics" | "omittedDiagnostics">,
): SaveResult => ({
  form: 1,
  draftId,
  tasks: tasks.saved.map(({ id, version, name }) => ({ taskId: id, versionId: version, name })),
  cases: cases.saved.map(({ id, version, taskId, name }) => ({ caseId: id, versionId: version, taskId, name })),
  removedTasks: tasks.removed.map(({ id }) => id),
  removedCases: cases.removed.map(({ id }) => id),
  diagnostics,
  omittedDiagnostics,
});

export const encodeResult = (result: SaveResult): Uint8Array =>
  Buffer.from(encodeJson(result as unknown as Json, maxResultBytes));

/** Throws for what is of another form. */
export function decodeResult(bytes: Uint8Array): SaveResult {
  const stored = JSON.parse(Buffer.from(bytes).toString()) as SaveResult;
  if ((stored.form as number) !== 1) {
    throw new QuasitError(codes.internal, "The result of a save has another form");
  }
  return stored;
}
