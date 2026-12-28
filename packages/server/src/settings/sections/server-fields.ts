import { type CommitIdentity, identityRule } from "@quasit/catalog";
import type { Json, JsonObject, TaskLimits } from "@quasit/core";

const limitKeys = [
  "timeoutMs",
  "maxDepth",
  "maxConcurrency",
  "maxToolCalls",
  "maxModelRequests",
  "maxTokens",
  "maxBytes",
] satisfies (keyof TaskLimits)[];

export function fields(value: Json | undefined, path: string, allowed: readonly string[]): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected an object at " + path);
  }
  for (const key of Object.keys(value)) {
    // Named by the object that holds it: a key the format does not define may be anything, a pasted secret included.
    if (!allowed.includes(key)) {
      throw new Error("Unknown field in " + path);
    }
  }
  return value;
}

export function limits(value: Json | undefined, base: string): Partial<TaskLimits> {
  const data = fields(value, base + "/limits", limitKeys);
  const result: Partial<TaskLimits> = {};
  for (const key of limitKeys) {
    const amount = data[key];
    if (amount === undefined) {
      continue;
    }
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) {
      throw new Error("Expected a nonnegative safe integer at " + base + "/limits/" + key);
    }
    result[key] = amount;
  }
  return result;
}

/** The publisher's name and email, each held to the rule the catalog writes a commit's identity by. */
export function publisher(value: Json | undefined, base: string): CommitIdentity {
  const data = fields(value, base + "/publisher", ["name", "email"]);
  const text = (key: "name" | "email") => {
    const given = data[key];
    const rule = typeof given === "string" ? identityRule(given) : "Expected text";
    if (rule !== undefined) {
      throw new Error(rule + " at " + base + "/publisher/" + key);
    }
    return given as string;
  };
  return { name: text("name"), email: text("email") };
}

export function captureOf(data: JsonObject, base: string) {
  const capture = data.captureConversation === undefined ? false : data.captureConversation;
  if (typeof capture !== "boolean") {
    throw new Error("Expected a boolean at " + base + "/captureConversation");
  }
  return capture;
}

export function maxSessionsOf(data: JsonObject, base: string) {
  const { maxSessions } = data;
  if (
    maxSessions !== undefined &&
    (typeof maxSessions !== "number" || !Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 2147483647)
  ) {
    throw new Error("Expected an integer from 1 to 2147483647 at " + base + "/maxSessions");
  }
  return maxSessions;
}

export function onFailureOf(data: JsonObject, base: string) {
  const { onFailure } = data;
  if (onFailure !== undefined && typeof onFailure !== "string") {
    throw new Error("Expected a task name at " + base + "/onFailure");
  }
  return onFailure;
}
