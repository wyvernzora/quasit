import { codes, type Json, type JsonObject, QuasitError, type TaskRevision } from "@quasit/core";

/** One trigger as the scheduler polls it, identified as `<workflow>#<index in its list>`. */
export interface ServerTrigger {
  readonly id: string;
  readonly workflow: string;
  readonly source: string;
  readonly everyMs: number;
  readonly settings: JsonObject;
  readonly overlap: boolean;
}

/** The schema that `properties.<key>` declares under an object schema, if any. */
function property(schema: JsonObject, key: string): Json | undefined {
  const { properties } = schema;
  if (!properties || typeof properties !== "object" || Array.isArray(properties)) return undefined;
  return Object.hasOwn(properties, key) ? properties[key] : undefined;
}

function declaresArray(schema: Json | undefined) {
  return !!schema && typeof schema === "object" && !Array.isArray(schema) && schema.type === "array";
}

/**
 * Read every trigger from the start-up snapshot and check only the structure the scheduler relies on: the source
 * exists, its output declares an `items` array, the workflow's input declares `items` and the trigger has `every`. The engine validates the
 * workflow's input against the items when each run starts.
 */
export function collectTriggers(snapshot: ReadonlyMap<string, TaskRevision>): ServerTrigger[] {
  const triggers: ServerTrigger[] = [];
  for (const { manifest } of snapshot.values()) {
    for (const [index, trigger] of (manifest.triggers ?? []).entries()) {
      const id = manifest.name + "#" + String(index);
      const at = `Trigger ${String(index)} of ${manifest.name}: `;
      const fail = (problem: string) => new QuasitError(codes.invalid, at + problem);
      const source = snapshot.get(trigger.source)?.manifest;
      if (!source) throw fail("Unknown source task " + trigger.source);
      if (!declaresArray(property(source.output, "items")))
        throw fail(`The output schema of ${trigger.source} declares no items array`);
      if (property(manifest.input, "items") === undefined) throw fail("The input schema declares no items property");
      const { every, overlap } = trigger;
      if (every === undefined) throw fail("The source task " + trigger.source + " needs every");
      triggers.push({
        id,
        workflow: manifest.name,
        source: trigger.source,
        everyMs: every * 1000,
        settings: trigger.with,
        overlap,
      });
    }
  }
  return triggers;
}
