import { type Overlay, type OverlayCatalog, overlayDigest } from "@quasit/catalog";
import { codes, QuasitError, type TaskLimits, type TaskSnapshot } from "@quasit/core";

import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import type { EnvelopeBody } from "../frames/kinds.js";

import { reachedTasks } from "./graph.js";
import { refuseLongNames } from "./names.js";
import { admittedLimits, refuseLargeInput, refuseUnsealable } from "./sizes.js";

/** The test plan is one the caller has checked. Only a test run may have an overlay. */
type RunRequest = Omit<EnvelopeBody, "snapshot" | "limits"> & {
  readonly overlay?: Overlay;
  /** The host's own ceilings, over core's defaults. */
  readonly limits?: Partial<TaskLimits>;
};

/**
 * Read the workspace once, keep the tasks that the run can reach, and answer what the run is to be started with. It
 * then executes those tasks, whatever becomes of the workspace.
 */
export async function admitRun(
  catalog: OverlayCatalog,
  revisions: TaskRevisionStore,
  { task, overlay, limits: ceilings, input: callerInput, test: callerPlan }: RunRequest,
): Promise<EnvelopeBody> {
  // The caller can change its own while admission waits.
  const input = structuredClone(callerInput);
  const test = structuredClone(callerPlan);
  if (overlay && !test) {
    throw new QuasitError(codes.invalid, "An overlay needs a test plan");
  }
  const limits = admittedLimits(ceilings);
  refuseLargeInput(input);
  const { tasks, ...source } = await readWorkspace(catalog, overlay);
  const reached = reachedTasks(tasks, task);
  refuseLongNames(reached, tasks, limits.maxDepth);
  const listed = reached.map(({ revision }) => revision);
  const envelope = { task, input, ...(test && { test }), limits, snapshot: { ...source, tasks: listed } };
  refuseUnsealable(envelope);
  // Before the answer, so no started run lists a revision that is not stored. One that no run lists does no harm.
  await revisions.keep(reached);
  return envelope;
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
