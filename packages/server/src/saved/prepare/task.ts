import type { JsonObject, TaskFormat } from "@quasit/core";

import type { TaskText } from "../commands/request.js";
import type { ObjectId } from "../identity/ids.js";
import { decodeTask, taskDigest } from "../save/authored.js";
import { objectDiagnostics } from "../save/diagnostic.js";

import type { Diagnostic } from "./diagnostic.js";
import type { PreparationLimits } from "./limits.js";
import { prepareLocal } from "./local.js";
import { type PreparationOutcome, type PreparationRequest, unavailable } from "./outcome.js";
import { preparationAbis } from "./product.js";

export type TaskFormats = Readonly<Record<string, TaskFormat>>;

/** The version, or nothing if it cannot be read or is not the one that is asked for. */
function storedTask({ authored, name, driver, authoredDigest }: PreparationRequest) {
  try {
    const task = decodeTask(authored);
    const isAsked = task.name === name && task.driver === driver && taskDigest(task) === authoredDigest;
    return isAsked ? task : undefined;
  } catch {
    return undefined;
  }
}

/** What keeps the texts from being given to the format. */
function textProblem(
  task: TaskText,
  taskId: ObjectId,
  { keys = [] }: TaskFormat,
  { textBytes }: PreparationLimits,
): Diagnostic | undefined {
  const field = (["options", "source"] as const).find(name => Buffer.byteLength(task[name]) > textBytes);
  if (field) {
    return { field, code: "text_too_large", message: "This is longer than a task may have" };
  }
  const [malformed] = objectDiagnostics({ kind: "task", taskId, field: "options" }, task.options);
  if (malformed) {
    return { field: "options", code: malformed.code, message: malformed.message };
  }
  // The key is not told: it may be anything, a pasted secret included.
  return Object.keys(JSON.parse(task.options) as JsonObject).every(key => keys.includes(key))
    ? undefined
    : { field: "options", code: "unknown_option", message: "The driver has no such option" };
}

/**
 * Turn one stored version into its product. It can take long, and can end the process it runs in, so call it only in
 * one that has nothing else to do. Throws whatever a format throws that is no mistake of the author.
 */
export function prepareTask(
  request: PreparationRequest,
  formats: TaskFormats,
  limits: PreparationLimits,
): PreparationOutcome {
  const { taskId, driver, abi } = request;
  const task = storedTask(request);
  if (!task) {
    return { state: "damaged" };
  }
  const format = formats[driver];
  if (!format || abi !== preparationAbis[driver]) {
    return unavailable("unsupported_abi");
  }
  const refused = ({ field, ...problem }: Diagnostic): PreparationOutcome => ({
    state: "refused",
    diagnostic: { subject: { kind: "task", taskId, field }, ...problem },
  });
  const problem = textProblem(task, taskId, format, limits);
  if (problem) {
    return refused(problem);
  }
  const options = JSON.parse(task.options) as JsonObject;
  const preparation = prepareLocal({ driver, source: task.source, options, abi }, format, limits.productBytes);
  return preparation.state === "refused" ? refused(preparation.diagnostic) : preparation;
}
