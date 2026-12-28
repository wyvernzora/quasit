import type { OverlaidOptions, Overlay, OverlayCatalog } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

import { relativeMessage, workspaceRoots } from "../check/diagnostics.js";

/**
 * A catalog whose target a pull replaces in one assignment. Each run takes one snapshot when it starts and resolves
 * every call against it, so a run in flight keeps the tasks it started with and only later runs see the new ones. A
 * load under an overlay reads the current target too, and its refusal names a file by its path from the root of
 * `workspace`, as a check does, so an answer that quotes it never shows where the server's disk keeps the workspace.
 */
export function catalogHolder(initial: OverlayCatalog, workspace: string) {
  let current = initial;
  return {
    snapshot: () => current.snapshot(),
    overlaid: async (overlay: Overlay, options?: OverlaidOptions) => {
      try {
        return await current.overlaid(overlay, options);
      } catch (error) {
        // The refusal keeps its class and what it carries, such as the commit it read; only its message changes.
        if (error instanceof QuasitError && error.code === codes.invalid) {
          error.message = relativeMessage(error.message, await workspaceRoots(workspace));
        }
        throw error;
      }
    },
    replace(next: OverlayCatalog) {
      current = next;
    },
  };
}
