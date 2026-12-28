import { type CommitIdentity, identityRule } from "@quasit/catalog";
import type { Json, JsonObject, TaskLimits } from "@quasit/core";

/** What `server` of a settings document holds, each setting it leaves out at its default. */
export interface ServerSettings {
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
  /** Who each commit a publish writes names as its author and committer. Unset is `defaultPublisher`. */
  readonly publisher?: CommitIdentity;
}

/** The author and committer of a published commit when the settings name none. */
export const defaultPublisher: CommitIdentity = { name: "Quasit", email: "quasit@localhost" };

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

function limits(value: Json | undefined, base: string): Partial<TaskLimits> {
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
function publisher(value: Json | undefined, base: string): CommitIdentity {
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

/**
 * Check `server` of a settings document by shape alone, whether its failure task exists aside. Every path in an error
 * starts with `base`, the object's JSON Pointer.
 */
export function serverSettings(value: Json, base: string): ServerSettings {
  const data = fields(value, base || "/", ["limits", "captureConversation", "maxSessions", "onFailure", "publisher"]);
  const capture = data.captureConversation === undefined ? false : data.captureConversation;
  if (typeof capture !== "boolean") {
    throw new Error("Expected a boolean at " + base + "/captureConversation");
  }
  const { maxSessions } = data;
  if (
    maxSessions !== undefined &&
    (typeof maxSessions !== "number" || !Number.isInteger(maxSessions) || maxSessions < 1 || maxSessions > 2147483647)
  ) {
    throw new Error("Expected an integer from 1 to 2147483647 at " + base + "/maxSessions");
  }
  const { onFailure } = data;
  if (onFailure !== undefined && typeof onFailure !== "string") {
    throw new Error("Expected a task name at " + base + "/onFailure");
  }
  return {
    limits: data.limits === undefined ? {} : limits(data.limits, base),
    captureConversation: capture,
    ...(maxSessions !== undefined && { maxSessions }),
    ...(onFailure !== undefined && { onFailure }),
    ...(data.publisher !== undefined && { publisher: publisher(data.publisher, base) }),
  };
}
