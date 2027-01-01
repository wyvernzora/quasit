import type { ChangeHost } from "../../durable/changes/make.js";
import type { Evaluating, LoadedRun } from "../../durable/evaluation.js";
import { openSavedRun } from "../../durable/frames/saved-run/argument.js";
import { driversFor, type DrivingHost } from "../../durable/host/drivers.js";
import { askedOf, loadedRun } from "../../durable/host/loaded.js";
import type { KeyRing } from "../../durable/key-ring.js";
import { type Reading, readPatiently } from "../../durable/patient-read.js";
import { uncoded } from "../../durable/safe-failure.js";
import { oneAtATime, type Queue } from "../../server/one-at-a-time.js";
import { isPassing } from "../../store/failure.js";
import { type SavedEnvelope, savedEnvelope } from "../load/envelope.js";
import { savedPermission } from "../load/permission.js";
import { loadRun } from "../load/run.js";
import { enterWorkflow } from "../occupancy/enter.js";
import { readCase } from "../read/case.js";
import { refusalIn } from "../read/refusal.js";
import type { ServerTool } from "../start/start.js";

import { type ReachedHost, savedOutside } from "./outside.js";
import { refuseUnadmitted, type TakenRun } from "./taken.js";

/** What the server has now. It can only carry out what a run was admitted with, and has no say in that. */
export interface SavedPreparingHost extends Omit<ReachedHost & DrivingHost, "changes"> {
  readonly keys: KeyRing;
  /** What runs change what the server stores with, each by a permission of its own. */
  readonly changes: Omit<ChangeHost, "holdPermission">;
  /** The server's own tools. */
  readonly tools: readonly ServerTool[];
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
    const readProven = () =>
      readSaved(host, run, () => readCase(host.db, selectors), reading).catch(uncoded("The case could not be read"));
    const proven = hasCase ? await readProven() : null;
    return savedEnvelope(body, proven);
  };
  let asked: Promise<SavedEnvelope> | undefined;
  return (reading: Reading) => (asked ??= read(reading));
}

/** Whether a run that has saved nothing is to do anything. One of a workflow is entered there. */
async function isToRun(host: Preparing, run: TakenRun, reading: Reading) {
  const { workflow: workflowId } = run.body;
  if (workflowId === null) {
    await readSaved(host, run, () => refuseUnadmitted(run, host.db), reading);
    return true;
  }
  return (await enterWorkflow(host.changes.sessions, { run, workflowId }, reading)) === "run";
}

/** Read all else of a run that has saved nothing, or nothing if it is not to do anything. */
async function loaded(
  host: Preparing,
  run: TakenRun,
  { limits, test }: SavedEnvelope,
  reading: Reading,
): Promise<LoadedRun | undefined> {
  const { id, body } = run;
  if (!(await isToRun(host, run, reading))) {
    return undefined;
  }
  const saved = await readSaved(host, run, () => loadRun(host, body), reading);
  const permitted = { ...host, changes: { ...host.changes, holdPermission: savedPermission(body) } };
  const outside = savedOutside(permitted, { id, body, live: test?.live, reading }, saved);
  const { tasks } = saved.graph;
  const driversOf = driversFor(permitted, { id, limits, test, tasks, leases: outside.leases, reading });
  // Core takes no run with a binding that is not granted, so a test binds also what it may not call.
  const policy = test ? () => true : saved.policy;
  return loadedRun({ ...saved, limits, driversOf, outside, policy });
}

/** Puts a run together from its argument and the saved versions that this names, and from nothing newer. */
export function preparingSaved(given: SavedPreparingHost): Evaluating["prepare"] {
  const host = { ...given, reads: oneAtATime() };
  return async (id, sealed) => {
    const run = { id, sealed, body: await openSavedRun(id, sealed, host.keys) };
    const { tasks, root } = run.body.selectors;
    const envelope = askingOnce(host, run);
    return {
      envelope: async reading => askedOf(await envelope(reading)),
      revision: tasks.find(task => task.id === root)?.version,
      load: async reading => loaded(host, run, await envelope(reading), reading),
    };
  };
}
