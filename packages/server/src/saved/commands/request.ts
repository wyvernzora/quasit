import type { ToolBinding } from "@quasit/core";

import type { ObjectId, VersionId } from "../identity/ids.js";

export interface TaskOriginal {
  readonly taskId: ObjectId;
  readonly versionId: VersionId;
}

export interface CaseOriginal {
  readonly caseId: string;
  readonly versionId: VersionId;
}

/** A version that the author saw. */
export type Original = TaskOriginal | CaseOriginal;

/** `source` is the text the driver reads: the module of a TypeScript task, the instructions of an inference task. */
export interface TaskText {
  readonly driver: "typescript" | "inference";
  readonly source: string;
  /** JSON as text, since its spelling is the author's. It need not be valid to be saved, and nor need the texts below. */
  readonly options: string;
  /** What the task does, for whoever may call it. */
  readonly description: string;
  /** The JSON Schemas of what the task takes and gives. An empty text is one that is still to be written. */
  readonly inputSchemaText: string;
  readonly outputSchemaText: string;
  /** The JSON object of the limits that the task sets itself. What it leaves out is for the host to say. */
  readonly limitsText: string;
}

type Pins = Pick<ToolBinding, "alias" | "revision" | "expected" | "with">;

/** `retain` keeps the link that this alias of the original has, wherever it leads. `select` chooses by name anew. */
export type ToolEdit = Pins &
  ({ readonly select: string; readonly retain?: never } | { readonly retain: string; readonly select?: never });

/** An answer for a call: a recorded one for exactly this input, or a mock for any input that has none recorded. */
export type FixtureText =
  | { readonly kind: "recorded"; readonly inputText: string; readonly outputText: string }
  | { readonly kind: "mock"; readonly outputText: string };

/** `retain` keeps the link of the fixture that has this index in the version that was seen, wherever it leads. */
export type FixtureEdit = FixtureText &
  ({ readonly select: string; readonly retain?: never } | { readonly retain: number; readonly select?: never });

/** What a case has beside its name and its owner. Each text is JSON as its author spells it, valid or not. */
export interface CaseText {
  readonly inputText: string;
  /** Null where the output is not compared. An empty text is one that is still to be written. */
  readonly expectedOutputText: string | null;
}

/** Replaces each field that is given. `fixtures` is the whole list. */
export interface EditCase extends Partial<CaseText> {
  readonly op: "editCase";
  readonly caseId: string;
  readonly fixtures?: readonly FixtureEdit[];
}

/** The name is that of a task which the same request creates. */
export type Owner =
  { readonly taskId: ObjectId; readonly taskName?: never } | { readonly taskName: string; readonly taskId?: never };

/** Replaces each field that is given. `tools` is the whole list. */
export interface EditTask extends Partial<TaskText> {
  readonly op: "editTask";
  readonly taskId: ObjectId;
  readonly tools?: readonly ToolEdit[];
}

/** Takes something out of the draft that may be nowhere else. */
interface Removal {
  readonly confirm: true;
}

/**
 * Puts the version of Live in place of the draft's, or removes the member where Live has none. A member that `versions`
 * does not list is expected to be missing from the draft.
 */
interface ToLive extends Removal {
  readonly liveVersionId: VersionId | null;
}

/** `cases` is every case the task has in the draft. They go with a task that is removed, and stay otherwise. */
interface WithCases {
  readonly taskId: ObjectId;
  readonly cases: readonly CaseOriginal[];
}

export type Edit =
  | (Pick<TaskText, "source"> &
      Partial<TaskText> & { readonly op: "createTask"; readonly name: string; readonly tools?: readonly ToolEdit[] })
  | EditTask
  /** Puts `newText`, as it is written, in place of the only `oldText` in the source. */
  | { readonly op: "replace"; readonly taskId: ObjectId; readonly oldText: string; readonly newText: string }
  | { readonly op: "renameTask"; readonly taskId: ObjectId; readonly name: string }
  | (Removal & WithCases & { readonly op: "deleteTask" })
  | (ToLive & WithCases & { readonly op: "discardTask" })
  | (Owner &
      Pick<CaseText, "inputText"> & {
        readonly op: "createCase";
        readonly name: string;
        readonly expectedOutputText?: string;
        readonly fixtures?: readonly FixtureEdit[];
      })
  | EditCase
  | { readonly op: "renameCase"; readonly caseId: string; readonly name: string }
  | (Owner & { readonly op: "moveCase"; readonly caseId: string })
  | (Removal & { readonly op: "deleteCase"; readonly caseId: string })
  | (ToLive & { readonly op: "discardCase"; readonly caseId: string })
  /** Makes the draft what Live is. It is the only edit of its request. */
  | (Removal & { readonly op: "discardDraft"; readonly draftId: string; readonly liveId: string });

/** Of one member, not of the whole draft. */
export type Discard = Extract<Edit, { readonly op: "discardTask" | "discardCase" }>;

export const isDiscard = (edit: Edit): edit is Discard => edit.op === "discardTask" || edit.op === "discardCase";

/** Edits of the draft, with what their author saw. Each sequence is decimal text that a `bigint` column can hold. */
export interface SaveRequest {
  readonly installationId: string;
  readonly restoreEpoch: string;
  readonly requestId: string;
  readonly draftSeq: string;
  readonly codeSeq: string;
  /** Of each member that is edited. */
  readonly versions: readonly Original[];
  /** Of each other member that the edits rest on. */
  readonly reads: readonly Original[];
  /** Names that no task had. */
  readonly absentNames: readonly string[];
  readonly edits: readonly Edit[];
}
