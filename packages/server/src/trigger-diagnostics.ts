import type { OverlaidSnapshot } from "@quasit/catalog";

import { type Diagnostic, yamlPositions } from "./check-diagnostics.js";
import { readTriggers } from "./manifest-triggers.js";
import { text } from "./workspace-bindings.js";

/**
 * Every trigger that start-up would refuse, by the rules start-up applies, as a diagnostic in its workflow's
 * `task.yaml` at its entry of `triggers`, with start-up's message. A server running a commit loads an overlay only for a
 * check or a test run, never as start-up or a pull does, so without this an overlaid trigger would never be checked.
 */
export function triggerDiagnostics(snapshot: OverlaidSnapshot): Diagnostic[] {
  const positions = new Map<string, ReturnType<typeof yamlPositions>>();
  return readTriggers(snapshot.tasks).problems.map(({ workflow, index, error }) => {
    let at = positions.get(workflow);
    if (!at) positions.set(workflow, (at = yamlPositions(text(snapshot, workflow, "task.yaml"))));
    const file = (snapshot.directories?.get(workflow) ?? workflow) + "/task.yaml";
    return { file, ...at(["triggers", index]), code: error.code, message: error.message };
  });
}
