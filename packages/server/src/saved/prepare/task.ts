import type { JsonObject, TaskFormat } from "@quasit/core";

import { oversizedField } from "../commands/bounds.js";
import type { TaskText } from "../commands/request.js";
import { decodeTask, taskDigest } from "../save/authored.js";
import { textProblem } from "../save/diagnostic.js";

import { contractIn, contractProblem } from "./contract.js";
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

function longText(task: TaskText, { textBytes }: PreparationLimits): Diagnostic | undefined {
  const field = oversizedField(task, textBytes);
  return field && { field, code: "text_too_large", message: "This is longer than a task may have" };
}

function optionsProblem(text: string, { keys = [] }: TaskFormat): Diagnostic | undefined {
  const malformed = textProblem("options", text);
  if (malformed) {
    return malformed;
  }
  // The key is not told: it may be anything, a pasted secret included.
  return Object.keys(JSON.parse(text) as JsonObject).every(key => keys.includes(key))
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
  // All are measured before any is parsed.
  const problem = longText(task, limits) ?? contractProblem(task) ?? optionsProblem(task.options, format);
  if (problem) {
    return refused(problem);
  }
  const { source } = task;
  const options = JSON.parse(task.options) as JsonObject;
  const fields = { driver, source, contract: contractIn(task), options, abi };
  const preparation = prepareLocal(fields, format, limits.productBytes);
  return preparation.state === "refused" ? refused(preparation.diagnostic) : preparation;
}
