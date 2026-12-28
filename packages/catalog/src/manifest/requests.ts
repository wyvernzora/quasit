import type { TaskLimits, Json, ToolBinding, Trigger } from "@quasit/core";

import { checkedSchema, knownFields, nonemptyText, taskName } from "./fields.js";

/** The object at `path/with`, which may be left out for an empty one. */
function withObject(value: Json | undefined, path: string) {
  const settings = value === undefined ? {} : value;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    throw new Error("Expected an object at " + path + "/with");
  }
  return settings;
}

function toolAlias(value: Json | undefined, path: string, aliases: Set<string>) {
  const alias = nonemptyText(value, path + "/alias");
  if (alias === "submit_response" || !/^[a-zA-Z0-9_-]{1,64}$/.test(alias)) {
    throw new Error("Invalid or reserved tool alias at " + path + "/alias");
  }
  if (aliases.has(alias)) {
    throw new Error("Duplicate tool alias: " + alias);
  }
  aliases.add(alias);
  return alias;
}

function expectedSchemas(value: Json | undefined, path: string) {
  const expected = knownFields(value, path + "/expected", ["input", "output"]);
  const input = checkedSchema(expected.input, path + "/expected/input");
  const output = checkedSchema(expected.output, path + "/expected/output");
  return { input, output };
}

function binding(item: Json, index: number, aliases: Set<string>): ToolBinding {
  const path = "/tools/" + String(index);
  const data = knownFields(item, path, ["alias", "target", "revision", "expected", "with"]);
  const alias = toolAlias(data.alias, path, aliases);
  const target = taskName(data.target, path + "/target");
  // The engine checks the pinned values against the target, which only the host resolves.
  const pins = withObject(data.with, path);
  const bound = {
    alias,
    target,
    ...(data.revision !== undefined && { revision: nonemptyText(data.revision, path + "/revision") }),
    ...(Object.keys(pins).length > 0 && { with: pins }),
  };
  if (data.expected === undefined) {
    return bound;
  }
  return { ...bound, expected: expectedSchemas(data.expected, path) };
}

export function bindings(value: Json): ToolBinding[] {
  if (!Array.isArray(value)) {
    throw new Error("Expected an array at /tools");
  }
  const aliases = new Set<string>();
  return value.map((item: Json, index) => binding(item, index, aliases));
}

export function limits(value: Json): Partial<TaskLimits> {
  const keys = [
    "timeoutMs",
    "maxDepth",
    "maxConcurrency",
    "maxToolCalls",
    "maxModelRequests",
    "maxTokens",
    "maxBytes",
  ] satisfies (keyof TaskLimits)[];
  const data = knownFields(value, "/limits", keys);
  const result: Partial<TaskLimits> = {};
  for (const key of keys) {
    const amount = data[key];
    if (amount === undefined) {
      continue;
    }
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) {
      throw new Error("Expected a nonnegative safe integer at /limits/" + key);
    }
    result[key] = amount;
  }
  return result;
}

/** The longest interval in whole seconds that a Node timer can wait. */
const maxEvery = 2147483;

function checkEvery(every: Json | undefined, path: string) {
  if (every !== undefined && (typeof every !== "number" || !Number.isInteger(every) || every < 1 || every > maxEvery)) {
    throw new Error("Expected an integer from 1 to " + String(maxEvery) + " at " + path + "/every");
  }
  return every;
}

function overlapAt(value: Json | undefined, path: string) {
  const overlap = value === undefined ? false : value;
  if (typeof overlap !== "boolean") {
    throw new Error("Expected a boolean at " + path + "/overlap");
  }
  return overlap;
}

/** One trigger at `path`, checked for its shape alone. */
export function trigger(item: Json, path: string): Trigger {
  const data = knownFields(item, path, ["source", "every", "with", "overlap"]);
  const source = taskName(data.source, path + "/source");
  const every = checkEvery(data.every, path);
  const settings = withObject(data.with, path);
  const overlap = overlapAt(data.overlap, path);
  return { source, ...(every !== undefined && { every }), with: settings, overlap };
}
