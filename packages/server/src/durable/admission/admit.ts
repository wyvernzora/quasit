import { type Overlay, type OverlayCatalog, overlayDigest } from "@quasit/catalog";
import {
  codes,
  type Json,
  QuasitError,
  type TaskLimits,
  type TaskRevision,
  type TaskSnapshot,
  type TestPlan,
} from "@quasit/core";

import type { LocalTools } from "../../engine/tools/local.js";
import type { TaskRevisionStore } from "../../store/task-revisions/store.js";
import { signedZero } from "../encode-json.js";
import type { EnvelopeBody } from "../frames/kinds.js";

import { digestOf } from "./catalog.js";
import { reachedTasks, refuseUnregistered } from "./graph.js";
import { refuseLongNames } from "./names.js";
import { admittedLimits, refuseLargeInput, refuseUnsealable } from "./sizes.js";
import { currentTerms, type TermsHost } from "./terms.js";
import { refuseUntestable } from "./test-bindings.js";
import { readTestRules, refuseOtherGrants } from "./test-rules.js";

/** What a run is admitted by, all of it the server's own. */
export interface AdmissionHost extends TermsHost {
  readonly catalog: OverlayCatalog;
  readonly revisions: TaskRevisionStore;
  /** Those of the tools that a run may know. Anything but the server's is for tests. */
  readonly registered?: LocalTools;
}

/** Only a test run may have an overlay. */
type RunRequest = Pick<EnvelopeBody, "task" | "input"> & {
  readonly test?: TestPlan;
  /** The real model requests of a test run, by explicit consent to this one start. Checked here. */
  readonly modelGrants?: Json;
  readonly overlay?: Overlay;
  /** The host's own ceilings, over core's defaults. */
  readonly limits?: Partial<TaskLimits>;
};

/**
 * Read the workspace once, keep the tasks that the run can reach, and answer what the run is to be started with. It
 * then executes those tasks, whatever becomes of the workspace, on the terms that the server has now.
 */
export async function admitRun(
  { catalog, revisions, registered, ...host }: AdmissionHost,
  { task, overlay: callerOverlay, limits: ceilings, input: callerInput, test: plan, modelGrants }: RunRequest,
): Promise<EnvelopeBody> {
  // The caller can change its own while admission waits.
  const input = structuredClone(callerInput);
  const limits = admittedLimits(ceilings);
  const test = readTestRules({ plan, modelGrants }, limits);
  const overlay = structuredClone(callerOverlay);
  if (overlay && !test) {
    throw new QuasitError(codes.invalid, "An overlay needs a test plan");
  }
  refuseLargeInput(input);
  const { tasks, ...source } = await readWorkspace(catalog, overlay);
  const reached = reachedTasks(tasks, task);
  const terms = currentTerms({ reached, tasks }, host, test ? "private" : "server");
  refuseUnregistered({ reached, tasks }, terms.hosts, registered);
  if (test) {
    refuseUntestable({ reached, tasks }, terms.hosts);
    refuseOtherGrants(reached, test);
  }
  const drivers = new Map(terms.hosts.map(({ contract, driver }) => [contract.name, driver]));
  refuseLongNames({ reached, tasks }, limits.maxDepth, target => drivers.get(target));
  // Once, so that the digests are of the very texts that are kept, and not of a row that is there already.
  const texts = reached.map(textOf);
  const pins = texts.map(({ revision, text }) => ({ revision, digest: digestOf(text) }));
  const envelope = { task, input, ...(test && { test }), limits, snapshot: { ...source, tasks: pins }, terms };
  refuseUnsealable(envelope);
  // Before the answer, so no started run lists a revision that is not stored. One that no run lists does no harm.
  await revisions.keep(texts);
  return envelope;
}

const textOf = (task: TaskRevision) => ({ revision: task.revision, text: JSON.stringify(task, signedZero) });

async function readWorkspace(catalog: OverlayCatalog, overlay: Overlay | undefined): Promise<TaskSnapshot> {
  const { tasks, commit } = await (overlay ? catalog.overlaid(overlay) : catalog.snapshot());
  return {
    tasks,
    ...(commit !== undefined && { commit }),
    // The catalog does not name the overlay it loaded under.
    ...(overlay && { overlayDigest: overlayDigest(overlay) }),
  };
}
