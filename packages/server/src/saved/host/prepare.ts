import type { TaskDriver } from "@quasit/core";

import { digestOf } from "../../durable/admission/catalog.js";
import type { Evaluating, LoadedRun, RunAsked } from "../../durable/evaluation.js";
import { openSavedRun } from "../../durable/frames/saved-run/argument.js";
import type { SavedRunBody } from "../../durable/frames/saved-run/body.js";
import { askedOf, loadedRun } from "../../durable/host/loaded.js";
import type { KeyRing } from "../../durable/key-ring.js";
import { type Reading, readPatiently } from "../../durable/patient-read.js";
import { oneAtATime, type Queue } from "../../server/one-at-a-time.js";
import { isPassing } from "../../store/failure.js";
import type { Queryable } from "../../store/queryable.js";
import { admissionOf } from "../../store/saved/admitted/runs.js";
import { savedEnvelope } from "../load/envelope.js";
import { loadRun } from "../load/run.js";
import { requireAdmitted } from "../read/argument.js";
import { readCase } from "../read/case.js";
import { refusalIn, RunRefusal } from "../read/refusal.js";
import type { ServerTool } from "../start/start.js";

import { type ReachedHost, savedOutside } from "./outside.js";

/** What the server has now. It can only carry out what a run was admitted with, and has no say in that. */
export interface SavedPreparingHost extends ReachedHost {
  readonly keys: KeyRing;
  readonly db: Queryable;
  /** The server's own tools. */
  readonly tools: readonly ServerTool[];
  /** The driver of TypeScript tasks. */
  readonly driver: TaskDriver;
}

/** A run that was taken off its queue. */
interface TakenRun {
  readonly id: string;
  readonly sealed: string;
  readonly body: SavedRunBody;
}

const waiting = { msg: "run waiting for its saved versions", code: "saved_versions_unavailable" };

interface Preparing extends SavedPreparingHost {
  /** The saved versions of one run can take as much memory as the largest ones may, so no two are read at once. */
  readonly reads: Queue;
}

/** Read what the run was admitted with, however long the database takes. Once the runs close no other read begins. */
function readSaved<T>({ reads }: Preparing, { id }: TakenRun, read: () => Promise<T>, reading: Reading) {
  const readInTurn = () =>
    reads.run(() => {
      reading.closing.throwIfAborted();
      return read();
    });
  return readPatiently(id, { read: readInTurn, isPassing, waiting }, reading).catch((error: unknown) => {
    throw refusalIn(error) ?? error;
  });
}

/** What the run was asked. Only a test of a saved case has that read, once. */
function askingOnce(host: Preparing, run: TakenRun) {
  const { body } = run;
  const { selectors } = body;
  // No other run waits for its turn here, since it may have to end, or to stop, while another reads.
  const hasCase = selectors.basis.kind === "test" && selectors.basis.case !== null;
  const read = async (reading: Reading) => {
    const proven = hasCase ? await readSaved(host, run, () => readCase(host.db, selectors), reading) : null;
    return askedOf(savedEnvelope(body, proven));
  };
  let asked: Promise<RunAsked> | undefined;
  return (reading: Reading) => (asked ??= read(reading));
}

/** Refuse an argument that is not the one by which the run was admitted, and a run that is to be deleted. */
async function refuseUnadmitted({ id, sealed, body }: TakenRun, db: Queryable) {
  const admission = await admissionOf(db, id);
  if (!admission) {
    throw new RunRefusal("not_admitted");
  }
  if (admission.isDeletionPlanned) {
    throw new RunRefusal("deletion_planned");
  }
  requireAdmitted({ digest: digestOf(sealed), selectors: body.selectors }, admission);
  if (body.workflow !== admission.workflowId) {
    throw new RunRefusal("workflow_mismatch");
  }
}

/**
 * Refuse a run of a schedule, of which it is not decided whether it is too late, and one of a poll, whose claims nobody
 * holds for it. What decides on the one and takes over the other goes in the place of this.
 */
function refuseUndecided({ body: { start } }: TakenRun) {
  if (start.kind === "schedule" || start.kind === "poll") {
    throw new RunRefusal("undecided_start");
  }
}

/** Read all else of a run that has saved nothing. */
async function loaded(
  host: Preparing,
  run: TakenRun,
  { limits, test }: RunAsked,
  reading: Reading,
): Promise<LoadedRun> {
  const { db, tools, driver } = host;
  const { id, body } = run;
  await readSaved(host, run, () => refuseUnadmitted(run, db), reading);
  refuseUndecided(run);
  const saved = await readSaved(host, run, () => loadRun({ db, tools, drivers: ["typescript"] }, body), reading);
  const outside = savedOutside(host, { id, body, live: test?.live, reading }, saved);
  // Core takes no run with a binding that is not granted, so a test binds also what it may not call.
  const policy = test ? () => true : saved.policy;
  return loadedRun({ ...saved, limits, driversOf: () => ({ typescript: driver }), outside, policy });
}

/** Puts a run together from its argument and the saved versions that this names, and from nothing newer. */
export function preparingSaved(given: SavedPreparingHost): Evaluating["prepare"] {
  const host = { ...given, reads: oneAtATime() };
  return async (id, sealed) => {
    const run = { id, sealed, body: await openSavedRun(id, sealed, host.keys) };
    const { tasks, root } = run.body.selectors;
    const envelope = askingOnce(host, run);
    return {
      envelope,
      revision: tasks.find(task => task.id === root)?.version,
      load: async reading => loaded(host, run, await envelope(reading), reading),
    };
  };
}
