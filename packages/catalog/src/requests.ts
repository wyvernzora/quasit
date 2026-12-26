import type { TaskLimits, Json, ToolBinding, Trigger } from "@quasit/core";

import { fields, name, schema, text } from "./fields.js";

export function bindings(value: Json): ToolBinding[] {
  if (!Array.isArray(value)) throw new Error("Expected an array at /tools");
  const aliases = new Set<string>();
  return value.map((item: Json, index) => {
    const path = "/tools/" + String(index);
    const data = fields(item, path, ["alias", "target", "revision", "expected", "with"]);
    const alias = text(data.alias, path + "/alias");
    if (alias === "submit_response" || !/^[a-zA-Z0-9_-]{1,64}$/.test(alias))
      throw new Error("Invalid or reserved tool alias at " + path + "/alias");
    if (aliases.has(alias)) throw new Error("Duplicate tool alias: " + alias);
    aliases.add(alias);
    const target = name(data.target, path + "/target");
    // The engine checks the pinned values against the target, which only the host resolves.
    const pins = data.with === undefined ? {} : data.with;
    if (!pins || typeof pins !== "object" || Array.isArray(pins))
      throw new Error("Expected an object at " + path + "/with");
    const binding = {
      alias,
      target,
      ...(data.revision !== undefined && { revision: text(data.revision, path + "/revision") }),
      ...(Object.keys(pins).length > 0 && { with: pins }),
    };
    if (data.expected === undefined) return binding;
    const expected = fields(data.expected, path + "/expected", ["input", "output"]);
    const input = schema(expected.input, path + "/expected/input");
    const output = schema(expected.output, path + "/expected/output");
    return { ...binding, expected: { input, output } };
  });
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
  const data = fields(value, "/limits", keys);
  const result: Partial<TaskLimits> = {};
  for (const key of keys) {
    const amount = data[key];
    if (amount === undefined) continue;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0)
      throw new Error("Expected a nonnegative safe integer at /limits/" + key);
    result[key] = amount;
  }
  return result;
}

/** The longest interval in whole seconds that a Node timer can wait. */
const maxEvery = 2147483;

/**
 * One trigger at `path`, as a manifest's `triggers` entry is checked. Without `withId`, a host that keeps the trigger
 * elsewhere refuses the `id` key as unknown.
 */
export function trigger(item: Json, path: string, withId = true): Trigger {
  const data = fields(item, path, [...(withId ? ["id"] : []), "source", "every", "with", "overlap"]);
  const { id } = data;
  if (id !== undefined && (typeof id !== "string" || id.length > 64 || !/^[a-z0-9][a-z0-9-]*$/.test(id)))
    throw new Error(
      "Expected up to 64 lowercase letters, digits or hyphens, not starting with a hyphen, at " + path + "/id",
    );
  const source = name(data.source, path + "/source");
  const { every } = data;
  if (every !== undefined && (typeof every !== "number" || !Number.isInteger(every) || every < 1 || every > maxEvery))
    throw new Error("Expected an integer from 1 to " + String(maxEvery) + " at " + path + "/every");
  const settings = data.with === undefined ? {} : data.with;
  if (!settings || typeof settings !== "object" || Array.isArray(settings))
    throw new Error("Expected an object at " + path + "/with");
  const overlap = data.overlap === undefined ? false : data.overlap;
  if (typeof overlap !== "boolean") throw new Error("Expected a boolean at " + path + "/overlap");
  return { ...(id !== undefined && { id }), source, ...(every !== undefined && { every }), with: settings, overlap };
}

export function triggers(value: Json): Trigger[] {
  if (!Array.isArray(value)) throw new Error("Expected an array at /triggers");
  return value.map((item: Json, index) => trigger(item, "/triggers/" + String(index)));
}
