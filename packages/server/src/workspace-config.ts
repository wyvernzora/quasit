import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { parseDocument, type YAMLError } from "yaml";

import { codes, type Json, type JsonObject, QuasitError, type TaskLimits } from "@quasit/core";

export interface WorkspaceConfig {
  /** Ceilings for every run. A manifest can only lower them for its subtree. */
  readonly limits: Readonly<Partial<TaskLimits>>;
  readonly captureConversation: boolean;
  /** The inference driver's cap on concurrent sessions for the whole process. Unset keeps the driver's default. */
  readonly maxSessions?: number;
}

const limitKeys = [
  "timeoutMs",
  "maxDepth",
  "maxConcurrency",
  "maxToolCalls",
  "maxModelRequests",
  "maxTokens",
  "maxBytes",
] satisfies (keyof TaskLimits)[];

/** Name the problem by its code and position. The library's message quotes the offending lines. */
function invalid({ code, linePos }: YAMLError) {
  const at = linePos ? ` at line ${String(linePos[0].line)}, column ${String(linePos[0].col)}` : "";
  return new Error(`Invalid YAML (${code})${at}`);
}

function json(value: unknown): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value !== "object") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(json);
  return Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(json);
}

/** Accept only JSON-compatible YAML: string keys, core tags, finite numbers and no aliases. */
function parseYaml(source: string): Json {
  const document = parseDocument(source, { stringKeys: true, schema: "core", resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) throw invalid(problem);
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (value === undefined) return null;
  if (!json(value)) throw new Error("Expected JSON-compatible YAML with finite numbers");
  return value;
}

function fields(value: Json | undefined, path: string, allowed: readonly string[]): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object at " + path);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error("Unknown field " + path.replace(/\/$/, "") + "/" + key);
  }
  return value;
}

function limits(value: Json | undefined): Partial<TaskLimits> {
  const data = fields(value, "/limits", limitKeys);
  const result: Partial<TaskLimits> = {};
  for (const key of limitKeys) {
    const amount = data[key];
    if (amount === undefined) continue;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0)
      throw new Error("Expected a nonnegative safe integer at /limits/" + key);
    result[key] = amount;
  }
  return result;
}

function parseConfig(source: string): WorkspaceConfig {
  const value = parseYaml(source);
  if (value === null) return { limits: {}, captureConversation: false };
  const data = fields(value, "/", ["limits", "captureConversation", "maxSessions"]);
  const capture = data.captureConversation === undefined ? false : data.captureConversation;
  if (typeof capture !== "boolean") throw new Error("Expected a boolean at /captureConversation");
  const { maxSessions } = data;
  if (
    maxSessions !== undefined &&
    (typeof maxSessions !== "number" || !Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 2147483647)
  )
    throw new Error("Expected an integer from 1 to 2147483647 at /maxSessions");
  return {
    limits: data.limits === undefined ? {} : limits(data.limits),
    captureConversation: capture,
    ...(maxSessions !== undefined && { maxSessions }),
  };
}

/** Load `quasit.yaml` from the workspace root. A workspace without one, or with an empty one, uses the defaults. */
export async function workspaceConfig(workspace: string): Promise<WorkspaceConfig> {
  let source: string;
  try {
    source = await readFile(join(workspace, "quasit.yaml"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { limits: {}, captureConversation: false };
    throw error;
  }
  try {
    return parseConfig(source);
  } catch (error) {
    throw new QuasitError(codes.invalid, "quasit.yaml: " + (error as Error).message, { cause: error });
  }
}
