import { isUint8Array } from "node:util/types";

import { taskTextBytes } from "../commands/bounds.js";
import type { TaskText } from "../commands/request.js";
import type { Digest, ObjectId, VersionId } from "../identity/ids.js";
import type { SavedDiagnostic } from "../save/diagnostic.js";

import { maxProductBytes, type ProductBytes } from "./product.js";

/** One stored version of a task, with what the set that selects it says of it. */
export interface PreparationRequest {
  readonly taskId: ObjectId;
  readonly versionId: VersionId;
  readonly name: string;
  readonly driver: TaskText["driver"];
  /** `taskDigest` of what the author wrote. */
  readonly authoredDigest: Digest;
  /** The one of `preparationAbis` that the result is kept under. */
  readonly abi: string;
  /** The version as it is stored. */
  readonly authored: Uint8Array;
}

export interface TaskDiagnostic extends SavedDiagnostic {
  readonly subject: Extract<SavedDiagnostic["subject"], { readonly kind: "task" }>;
}

export const unavailableReasons = [
  /** The ABI is not one that this server prepares for. */
  "unsupported_abi",
  /** The stored version is larger than the limit. */
  "record_too_large",
  /** Something threw that no task format knows as a mistake, a compiler that ran out of stack included. */
  "failed",
  "timeout",
  /** The process was aborted, which V8 does where the heap is used up. */
  "out_of_memory",
  /** The process ended in any other way without an answer. */
  "exited",
  /** The process sent what is no answer to the request. */
  "malformed_answer",
  "closed",
] as const;

export type UnavailableReason = (typeof unavailableReasons)[number];

export type PreparationOutcome =
  | ({ readonly state: "prepared" } & ProductBytes)
  /** The author has to correct the version. It is refused the same each time. */
  | { readonly state: "refused"; readonly diagnostic: TaskDiagnostic }
  /** What is stored cannot be read, or is not what the set says it is. */
  | { readonly state: "damaged" }
  /** Nothing is known of the version. */
  | { readonly state: "unavailable"; readonly reason: UnavailableReason };

export const unavailable = (reason: UnavailableReason) => ({ state: "unavailable", reason }) as const;

/** What the process answers. The version tells an answer from one to an earlier request. */
export interface PreparationAnswer {
  readonly versionId: VersionId;
  readonly outcome: PreparationOutcome;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const isAbsentOr = (value: unknown, isOne: (value: unknown) => boolean) => value === undefined || isOne(value);

/** Whether what it says of its place, if anything, is a pointer and whole numbers. */
const hasPlace = ({ pointer, line, column }: Record<string, unknown>) =>
  isAbsentOr(pointer, it => typeof it === "string") &&
  isAbsentOr(line, Number.isSafeInteger) &&
  isAbsentOr(column, Number.isSafeInteger);

/** Whether it is a diagnostic of this task. */
export function isDiagnostic(value: unknown, taskId: ObjectId): value is TaskDiagnostic {
  if (!isObject(value) || !isObject(value.subject)) {
    return false;
  }
  const { subject } = value;
  const isOfTask = subject.kind === "task" && subject.taskId === taskId;
  const hasField = typeof subject.field === "string" && Object.hasOwn(taskTextBytes, subject.field);
  const hasTexts = typeof value.code === "string" && typeof value.message === "string";
  return isOfTask && hasField && hasTexts && hasPlace(value);
}

function isProduct({ bytes, digest }: Record<string, unknown>) {
  const hasBytes = isUint8Array(bytes) && bytes.length > 0 && bytes.length <= maxProductBytes;
  return hasBytes && typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest);
}

function isOutcome(outcome: Record<string, unknown>, taskId: ObjectId) {
  switch (outcome.state) {
    case "prepared":
      return isProduct(outcome);
    case "refused":
      return isDiagnostic(outcome.diagnostic, taskId);
    case "damaged":
      return true;
    case "unavailable":
      return unavailableReasons.some(reason => reason === outcome.reason);
    default:
      return false;
  }
}

/** The outcome in what a process sent, or nothing if it is no answer to the request. */
export function outcomeIn(message: unknown, { taskId, versionId }: PreparationRequest) {
  if (!isObject(message) || message.versionId !== versionId || !isObject(message.outcome)) {
    return undefined;
  }
  const { outcome } = message;
  return isOutcome(outcome, taskId) ? (outcome as PreparationOutcome) : undefined;
}
