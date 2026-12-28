import type { Overlay } from "../checkout/overlay.js";
import { isNames } from "../contracts/list.js";
import { ClientError, isObject, requestServer } from "../server/request.js";

/** One problem `POST /check` found. */
export interface Diagnostic {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
  readonly code: string;
  readonly message: string;
}

/** The answer of `POST /check`. */
export interface CheckAnswer {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly unreachable: readonly string[];
  readonly unusable: readonly string[];
  readonly unverified: readonly { readonly file: string; readonly alias: string; readonly target: string }[];
  /** Each place a TypeScript task's code names one of its tools. */
  readonly references: readonly {
    readonly file: string;
    readonly alias: string;
    readonly line: number;
    readonly column: number;
  }[];
  /** Each binding of a TypeScript task that its code never names. */
  readonly unreferenced: readonly { readonly file: string; readonly alias: string }[];
  /** Generated declarations by the path from the workspace root to write them at. */
  readonly types: Readonly<Record<string, string>>;
  readonly commit?: string;
}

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
export function isCheck(value: unknown): value is Omit<CheckAnswer, "types"> {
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

function isAnswer(value: unknown): value is CheckAnswer {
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
export async function checkWorkspace(server: string, timeoutMs = 120_000, overlay?: Overlay): Promise<CheckAnswer> {
  const body = await requestServer(server, "/check", {
    timeoutMs,
    body: JSON.stringify(overlay ? { overlay } : {}),
  });
  if (!isAnswer(body)) {
    throw new ClientError("The server's answer is not a check");
  }
  return body;
}
