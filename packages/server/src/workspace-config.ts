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
    // Named by the object that holds it: a key the format does not define may be anything, a pasted secret included.
    if (!allowed.includes(key)) throw new Error("Unknown field in " + path);
  }
  return value;
}

function limits(value: Json | undefined, base: string): Partial<TaskLimits> {
  const data = fields(value, base + "/limits", limitKeys);
  const result: Partial<TaskLimits> = {};
  for (const key of limitKeys) {
    const amount = data[key];
    if (amount === undefined) continue;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0)
      throw new Error("Expected a nonnegative safe integer at " + base + "/limits/" + key);
    result[key] = amount;
  }
  return result;
}

/**
 * Check an object that holds what `quasit.yaml` does, for a host that keeps it elsewhere. Every path in an error starts
 * with `base`, the object's JSON Pointer.
 */
export function configOf(value: Json, base: string): WorkspaceConfig {
  const data = fields(value, base || "/", ["limits", "captureConversation", "maxSessions", "onFailure"]);
  const capture = data.captureConversation === undefined ? false : data.captureConversation;
  if (typeof capture !== "boolean") throw new Error("Expected a boolean at " + base + "/captureConversation");
  const { maxSessions } = data;
  if (
    maxSessions !== undefined &&
    (typeof maxSessions !== "number" || !Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 2147483647)
  )
    throw new Error("Expected an integer from 1 to 2147483647 at " + base + "/maxSessions");
  const { onFailure } = data;
  // Start-up checks that a task of this name exists, which rejects every string that is not a task name.
  if (onFailure !== undefined && typeof onFailure !== "string")
    throw new Error("Expected a task name at " + base + "/onFailure");
  return {
    limits: data.limits === undefined ? {} : limits(data.limits, base),
    captureConversation: capture,
    ...(maxSessions !== undefined && { maxSessions }),
    ...(onFailure !== undefined && { onFailure }),
  };
}

function parseConfig(source: string): WorkspaceConfig {
  const value = parseYaml(source);
  return value === null ? { limits: {}, captureConversation: false } : configOf(value, "");
}

/** Parse the text of `quasit.yaml`, or undefined without one. A missing or empty file gives the defaults. */
export function workspaceConfig(source: string | undefined): WorkspaceConfig {
  if (source === undefined) return { limits: {}, captureConversation: false };
  try {
    return parseConfig(source);
  } catch (error) {
    throw new QuasitError(codes.invalid, "quasit.yaml: " + (error as Error).message, { cause: error });
  }
}
