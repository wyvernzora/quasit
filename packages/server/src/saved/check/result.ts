import type { AuthoredField, CaseField } from "../commands/bounds.js";
import type { Digest, ObjectId } from "../identity/ids.js";
import type { UnavailableReason } from "../prepare/outcome.js";

/** Something that an author has to correct. */
export interface CheckFinding {
  readonly code: string;
  /** It quotes nothing of what was written. */
  readonly message: string;
  /** What of a task or a case it is about. The workspace has none. */
  readonly field?: AuthoredField | "tools" | CaseField;
  /** Of the binding that is at fault. */
  readonly alias?: string;
  /** Of the fixture that is at fault, its place among those of the case. */
  readonly fixture?: number;
  readonly line?: number;
  readonly column?: number;
}

/**
 * A binding to a tool of a connection that could not be asked. The types were checked against `contract`, so whoever
 * reviews the snapshot later has this one thing to confirm.
 */
export interface UnresolvedEdge {
  readonly alias: string;
  readonly connection: ObjectId;
  readonly tool: string;
  /** Of the interface that the check assumed. */
  readonly contract: Digest;
  /** The author pinned the interface, or it was seen before at the same destination. */
  readonly basis: "pinned" | "same destination";
}

export interface Findings {
  readonly findings: readonly CheckFinding[];
  /** How many more there are, only ever beside as many findings as a report may list. */
  readonly omitted: number;
}

export interface TaskReport extends Findings {
  readonly taskId: ObjectId;
  /** Whether everything that this task alone decides was checked: its schemas, its bindings and its types. */
  readonly isLocalComplete: boolean;
  /** The tasks it calls that keep it from being checked. */
  readonly blockedBy: readonly ObjectId[];
  readonly unresolved: readonly UnresolvedEdge[];
}

export interface CaseReport extends Findings {
  readonly caseId: string;
}

/**
 * What the checker found. A list of tasks says which it looked at, so one that is not listed was not checked. Tasks and
 * cases are sorted by ID.
 */
export interface CheckReport {
  readonly tasks: readonly TaskReport[];
  readonly cases: readonly CaseReport[];
  /** Of no task or case alone, such as a connection's name. */
  readonly workspace: Findings;
}

/** Why nothing is known of a snapshot. */
export type CheckFailure =
  | UnavailableReason
  /** The process has another version or another check. */
  | "busy"
  /** What the check goes by is not what it was asked in any more. */
  | "context_changed"
  /** What there is to read comes to more than one check may have. */
  | "selection_too_large"
  /** What was found comes to more than a report may have. */
  | "report_too_large"
  /** A version or a product that the snapshot needs is gone, or a case cannot be read. */
  | "damaged_record";

export type CheckResult =
  | { readonly state: "checked"; readonly attemptId: string; readonly report: CheckReport }
  /** The host failed, so nothing is known of the snapshot, and no author is told that anything is wrong with it. */
  | { readonly state: "unavailable"; readonly attemptId: string; readonly reason: CheckFailure };

export type Verdict =
  | "valid"
  /** The content is at fault. */
  | "invalid"
  /** Nothing was found, but a task that it calls cannot be used. */
  | "blocked"
  /** Nothing was found, but not all was checked. */
  | "incomplete";

export function taskVerdict({ findings, blockedBy, isLocalComplete, unresolved }: TaskReport): Verdict {
  if (findings.length > 0) {
    return "invalid";
  }
  if (blockedBy.length > 0) {
    return "blocked";
  }
  return isLocalComplete && unresolved.length === 0 ? "valid" : "incomplete";
}

/** Whether nothing at all stands against what was checked. It says nothing of the tasks that were not. */
export const isClean = ({ tasks, cases, workspace }: CheckReport) =>
  [workspace, ...cases].every(({ findings }) => findings.length === 0) &&
  tasks.every(task => taskVerdict(task) === "valid");

/**
 * Whether nothing is wrong and nothing was left out, apart from the interfaces that nobody could ask for. Such an edge
 * stays outstanding: it was only checked against an interface that is assumed.
 */
export const isSound = ({ tasks, ...others }: CheckReport) =>
  isClean({ ...others, tasks: tasks.map(task => ({ ...task, unresolved: [] })) });
