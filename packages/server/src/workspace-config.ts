import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { codes, type Json, type JsonObject, QuasitError, type TaskLimits } from "@quasit/core";

import { parseYaml } from "./parse-yaml.js";

export interface WorkspaceConfig {
  /**
   * Ceilings for every run. A manifest can only lower them for its subtree, except `maxConcurrency`, which it sets
   * for its own invocation alone.
   */
  readonly limits: Readonly<Partial<TaskLimits>>;
  readonly captureConversation: boolean;
  /** The inference driver's cap on concurrent sessions for the whole process. Unset keeps the driver's default. */
  readonly maxSessions?: number;
  /** The task that is run to report a failure. Unset reports nothing. */
  readonly onFailure?: string;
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
  const data = fields(value, "/", ["limits", "captureConversation", "maxSessions", "onFailure"]);
  const capture = data.captureConversation === undefined ? false : data.captureConversation;
  if (typeof capture !== "boolean") throw new Error("Expected a boolean at /captureConversation");
  const { maxSessions } = data;
  if (
    maxSessions !== undefined &&
    (typeof maxSessions !== "number" || !Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 2147483647)
  )
    throw new Error("Expected an integer from 1 to 2147483647 at /maxSessions");
  const { onFailure } = data;
  // Start-up checks that a task of this name exists, which rejects every string that is not a task name.
  if (onFailure !== undefined && typeof onFailure !== "string") throw new Error("Expected a task name at /onFailure");
  return {
    limits: data.limits === undefined ? {} : limits(data.limits),
    captureConversation: capture,
    ...(maxSessions !== undefined && { maxSessions }),
    ...(onFailure !== undefined && { onFailure }),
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
