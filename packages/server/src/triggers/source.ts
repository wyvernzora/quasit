import type { Json, JsonObject, TaskRevision, Trigger } from "@quasit/core";

import { scheduleOf, type TriggerFail } from "./schedule-settings.js";

/** The schema that `properties.<key>` declares under an object schema, if any. */
export function property(schema: JsonObject, key: string): Json | undefined {
  const { properties } = schema;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) {
    return undefined;
  }
  return Object.hasOwn(properties, key) ? properties[key] : undefined;
}

/** Whether a task with this output schema can be polled. */
export function declaresItems(output: JsonObject) {
  const schema = property(output, "items");
  return !!schema && typeof schema === "object" && !Array.isArray(schema) && schema.type === "array";
}

/**
 * What a trigger starts from, checked against the tasks of a snapshot: the builtin `schedule`, whose settings must be
 * valid, or a task that exists, declares an `items` array in its output and is polled every `every` seconds.
 */
export function triggerSource(snapshot: ReadonlyMap<string, TaskRevision>, trigger: Trigger, fail: TriggerFail) {
  if (trigger.source === "schedule") {
    return { schedule: scheduleOf(trigger.every, trigger.with, fail) };
  }
  const source = snapshot.get(trigger.source)?.manifest;
  if (!source) {
    throw fail("unknown_source", "/source", "Unknown source task");
  }
  if (!declaresItems(source.output)) {
    throw fail("source_without_items", "/source", "The output schema of the source task declares no items array");
  }
  if (trigger.every === undefined) {
    throw fail("every_missing", "/every", "A task source needs every");
  }
  return { source: trigger.source, everyMs: trigger.every * 1000, settings: trigger.with };
}
