import type { Cron } from "croner";

import { codes, type Json, type JsonObject, QuasitError, type TaskRevision, type Trigger } from "@quasit/core";

import { scheduleOf } from "./schedule-settings.js";

interface Identity {
  /** `<workflow>#<key>`, where the key is the trigger's `id` or else its source. Trigger state is stored under it. */
  readonly id: string;
  readonly workflow: string;
  readonly overlap: boolean;
}

/** A trigger whose source is a task, which the scheduler polls every `everyMs`. */
export interface PolledTrigger extends Identity {
  readonly source: string;
  readonly everyMs: number;
  readonly settings: JsonObject;
}

/** A trigger on the builtin `schedule` source, which starts a run at each time its expression names. */
export interface ScheduleTrigger extends Identity {
  readonly schedule: Cron;
}

export type ServerTrigger = PolledTrigger | ScheduleTrigger;

/** The schema that `properties.<key>` declares under an object schema, if any. */
function property(schema: JsonObject, key: string): Json | undefined {
  const { properties } = schema;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return undefined;
  return Object.hasOwn(properties, key) ? properties[key] : undefined;
}

function declaresArray(schema: Json | undefined) {
  return !!schema && typeof schema === "object" && !Array.isArray(schema) && schema.type === "array";
}

function polled(snapshot: ReadonlyMap<string, TaskRevision>, trigger: Trigger, fail: (problem: string) => Error) {
  const source = snapshot.get(trigger.source)?.manifest;
  if (!source) throw fail("Unknown source task " + trigger.source);
  if (!declaresArray(property(source.output, "items")))
    throw fail(`The output schema of ${trigger.source} declares no items array`);
  if (trigger.every === undefined) throw fail("The source task " + trigger.source + " needs every");
  return { source: trigger.source, everyMs: trigger.every * 1000, settings: trigger.with };
}

/** A trigger that start-up would refuse: its workflow, its index in the workflow's `triggers`, and why. */
export interface TriggerProblem {
  readonly workflow: string;
  readonly index: number;
  readonly error: QuasitError;
}

/**
 * Read every trigger of a snapshot and check only the structure the scheduler relies on. The source `schedule` is
 * always the builtin one and needs valid settings. Any other source is a task that must exist and declare an `items`
 * array in its output, and the trigger needs `every`. The workflow's input must declare `items`. The engine validates
 * the workflow's input against the items when each run starts. Two triggers of one workflow cannot share a key,
 * because they would share an ID. Every problem is returned, in the order start-up meets them, so that a check reports
 * them all and start-up refuses with the first; the triggers are only whole when there are none.
 */
export function readTriggers(snapshot: ReadonlyMap<string, TaskRevision>) {
  const triggers: ServerTrigger[] = [];
  const problems: TriggerProblem[] = [];
  for (const { manifest } of snapshot.values()) {
    const indexes = new Map<string, number>();
    for (const [index, trigger] of (manifest.triggers ?? []).entries()) {
      const record = (error: QuasitError) => problems.push({ workflow: manifest.name, index, error });
      const id = manifest.name + "#" + (trigger.id ?? trigger.source);
      const at = `Trigger ${String(index)} of ${manifest.name}: `;
      const fail = (problem: string) => new QuasitError(codes.invalid, at + problem);
      let source: { schedule: Cron } | ReturnType<typeof polled> | undefined;
      try {
        source =
          trigger.source === "schedule" ? { schedule: scheduleOf(trigger, fail) } : polled(snapshot, trigger, fail);
      } catch (error) {
        if (!(error instanceof QuasitError)) throw error;
        record(error);
      }
      if (property(manifest.input, "items") === undefined) record(fail("The input schema declares no items property"));
      const other = indexes.get(id);
      if (other !== undefined)
        record(
          new QuasitError(
            codes.invalid,
            `Triggers ${String(other)} and ${String(index)} of ${manifest.name}: Both have the ID ${id}; give one of them an id`,
          ),
        );
      else indexes.set(id, index);
      if (source) triggers.push({ id, workflow: manifest.name, overlap: trigger.overlap, ...source });
    }
  }
  return { triggers, problems };
}

/** The triggers of the start-up snapshot, or a refusal with the first problem `readTriggers` finds. */
export function collectTriggers(snapshot: ReadonlyMap<string, TaskRevision>): ServerTrigger[] {
  const { triggers, problems } = readTriggers(snapshot);
  if (problems[0]) throw problems[0].error;
  return triggers;
}
