import { type Overlay, type OverlayCatalog, overlayDigest } from "@quasit/catalog";
import { codes, QuasitError, type TaskRevision, type TaskSnapshot } from "@quasit/core";

import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import type { EnvelopeBody } from "../frames/kinds.js";

import { refuseUnsupported } from "./unsupported.js";

/** The test plan is one the caller has checked. Only a test run may have an overlay. */
type RunRequest = Omit<EnvelopeBody, "snapshot"> & { readonly overlay?: Overlay };

/**
 * Read the workspace once, keep the tasks that the run can reach, and answer what the run is to be started with. It
 * then executes those tasks, whatever becomes of the workspace.
 */
export async function admitRun(
  catalog: OverlayCatalog,
  revisions: TaskRevisionStore,
  { task, input, test, overlay }: RunRequest,
): Promise<EnvelopeBody> {
  if (overlay && !test) {
    throw new QuasitError(codes.invalid, "An overlay needs a test plan");
  }
  const { tasks, ...source } = await readWorkspace(catalog, overlay);
  const reached = reachedTasks(tasks, task);
  refuseUnsupported(reached, tasks);
  // Before the answer, so no started run lists a revision that is not stored. One that no run lists does no harm.
  await revisions.keep(reached);
  const listed = reached.map(({ revision }) => revision);
  return { task, input, ...(test && { test }), snapshot: { ...source, tasks: listed } };
}

async function readWorkspace(catalog: OverlayCatalog, overlay: Overlay | undefined): Promise<TaskSnapshot> {
  const { tasks, commit } = await (overlay ? catalog.overlaid(overlay) : catalog.snapshot());
  return {
    tasks,
    ...(commit !== undefined && { commit }),
    // The catalog does not name the overlay it loaded under.
    ...(overlay && { overlayDigest: overlayDigest(overlay) }),
  };
}

/** The root and every task that its bindings lead to. A target that is no task is a tool of another source. */
function reachedTasks(tasks: TaskSnapshot["tasks"], name: string): TaskRevision[] {
  const root = tasks.get(name);
  if (!root) {
    throw new QuasitError(codes.unavailable, "Unknown task: " + name);
  }
  // The walk also visits what is added on the way, each task once.
  const reached = new Set([root]);
  for (const { manifest } of reached) {
    for (const { target } of manifest.tools ?? []) {
      const child = tasks.get(target);
      if (child) {
        reached.add(child);
      }
    }
  }
  return [...reached];
}
