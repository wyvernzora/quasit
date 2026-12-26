import { codes, QuasitError, type TaskRevision } from "@quasit/core";

import { property, triggerSource } from "./trigger-source.js";

/** A trigger of a manifest that the checks refuse: its workflow, its index in the workflow's `triggers`, and why. */
export interface TriggerProblem {
  readonly workflow: string;
  readonly index: number;
  readonly error: QuasitError;
}

/**
 * Check every trigger a manifest of the snapshot declares. Each needs a valid source, the workflow's input must declare
 * `items`, and two triggers of one workflow cannot share a key, its `id` or else its source. Every problem is returned.
 */
export function readTriggers(snapshot: ReadonlyMap<string, TaskRevision>) {
  const problems: TriggerProblem[] = [];
  for (const { manifest } of snapshot.values()) {
    const indexes = new Map<string, number>();
    for (const [index, trigger] of (manifest.triggers ?? []).entries()) {
      const record = (error: QuasitError) => problems.push({ workflow: manifest.name, index, error });
      const id = manifest.name + "#" + (trigger.id ?? trigger.source);
      const at = `Trigger ${String(index)} of ${manifest.name}: `;
      try {
        triggerSource(snapshot, trigger, (_code, _field, rule) => new QuasitError(codes.invalid, at + rule));
      } catch (error) {
        if (!(error instanceof QuasitError)) throw error;
        record(error);
      }
      if (property(manifest.input, "items") === undefined)
        record(new QuasitError(codes.invalid, at + "The input schema declares no items property"));
      const other = indexes.get(id);
      if (other !== undefined)
        record(
          new QuasitError(
            codes.invalid,
            `Triggers ${String(other)} and ${String(index)} of ${manifest.name}: Both have the ID ${id}; give one of them an id`,
          ),
        );
      else indexes.set(id, index);
    }
  }
  return { problems };
}
