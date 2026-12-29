import * as api from "@quasit/api";

import { isNames } from "../contracts/list.js";
import { ClientError, isObject, serverSender } from "../server/request.js";

const hasStrings = (value: Record<string, unknown>, keys: readonly string[]) =>
  keys.every(key => typeof value[key] === "string");
const isPosition = (value: unknown) => value === undefined || (Number.isSafeInteger(value) && (value as number) > 0);
const isDiagnostic = (value: unknown) =>
  isObject(value) &&
  hasStrings(value, ["file", "code", "message"]) &&
  isPosition(value.line) &&
  isPosition(value.column);
const isUnverified = (value: unknown) => isObject(value) && hasStrings(value, ["file", "alias", "target"]);
const isReference = (value: unknown) =>
  isObject(value) &&
  hasStrings(value, ["file", "alias"]) &&
  value.line !== undefined &&
  isPosition(value.line) &&
  value.column !== undefined &&
  isPosition(value.column);
const isUnreferenced = (value: unknown) => isObject(value) && hasStrings(value, ["file", "alias"]);

const isListOf = (value: unknown, isItem: (item: unknown) => boolean) => Array.isArray(value) && value.every(isItem);

/** Whether `value` is a check's answer without its `types`, as a publish that the check refuses holds it. */
export function isCheck(value: unknown): value is Omit<api.CheckAnswer, "types"> {
  if (!isObject(value)) {
    return false;
  }
  const { ok, diagnostics, unreachable, unusable, unverified, references, unreferenced, commit } = value;
  return (
    typeof ok === "boolean" &&
    isListOf(diagnostics, isDiagnostic) &&
    isNames(unreachable) &&
    isNames(unusable) &&
    isListOf(unverified, isUnverified) &&
    isListOf(references, isReference) &&
    isListOf(unreferenced, isUnreferenced) &&
    (commit === undefined || typeof commit === "string")
  );
}

function isAnswer(value: unknown): value is api.CheckAnswer {
  if (!isCheck(value)) {
    return false;
  }
  const { types } = value as { types?: unknown };
  return isObject(types) && Object.values(types).every(text => typeof text === "string");
}

/**
 * Ask the server at `server` to check its workspace, under `overlay` when given, waiting `timeoutMs` at most for the
 * whole answer: a check may wait in line and then work for a minute.
 */
export async function checkWorkspace(
  server: string,
  timeoutMs = 120_000,
  overlay?: api.Overlay,
): Promise<api.CheckAnswer> {
  const via = serverSender(server, { timeoutMs });
  const body: unknown = await api.checkWorkspace(overlay ? { overlay } : {}, { via });
  if (!isAnswer(body)) {
    throw new ClientError("The server's answer is not a check");
  }
  return body;
}
