import { type Overlay, type OverlayCatalog, overlayDigest } from "@quasit/catalog";
import { codes, QuasitError, type TaskLimits, type TaskRevision, type TaskSnapshot } from "@quasit/core";

import { writingTools } from "../../engine/tools/writers.js";
import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import type { EnvelopeBody } from "../frames/kinds.js";

import { refuseLongNames } from "./names.js";
import { admittedLimits, refuseLargeInput, refuseUnsealable } from "./sizes.js";

/** The one task driver that the host of durable runs has. */
const durableDriver = "typescript";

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

/**
 * The root and every task that its bindings lead to. A target that is no task is a tool of another source. Refuses a
 * run that can reach what the host of durable runs does not have, whatever its test plan would answer.
 */
function reachedTasks(tasks: TaskSnapshot["tasks"], name: string): TaskRevision[] {
  const root = tasks.get(name);
  if (!root) {
    throw new QuasitError(codes.unavailable, "Unknown task: " + name);
  }
  // The walk also visits what is added on the way, each task once.
  const reached = new Set([root]);
  for (const { manifest } of reached) {
    const { driver, tools = [] } = manifest;
    if (driver !== durableDriver) {
      throw unsupported(`Task ${manifest.name} runs on the driver ${driver}. A durable run has only ${durableDriver}`);
    }
    for (const { target } of tools) {
      const child = tasks.get(target);
      if (child) {
        reached.add(child);
      } else if (writingTools.has(target)) {
        throw unsupported(`Task ${manifest.name} uses ${target}. A durable run cannot use a tool that writes`);
      }
    }
  }
  return [...reached];
}

const unsupported = (message: string) => new QuasitError(codes.invalid, message);
