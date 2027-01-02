import { runOwner } from "../../durable/changes/owner.js";
import type { Evaluating, LoadedRun } from "../../durable/evaluation.js";
import { openSavedRun } from "../../durable/frames/saved-run/argument.js";
import { askedOf } from "../../durable/host/loaded.js";
import type { KeyRing } from "../../durable/key-ring.js";
import type { Reading } from "../../durable/patient-read.js";
import { uncoded } from "../../durable/safe-failure.js";
import { oneAtATime } from "../../server/one-at-a-time.js";
import { type SavedEnvelope, savedEnvelope } from "../load/envelope.js";
import { loadRun } from "../load/run.js";
import { enterAutomation } from "../occupancy/enter.js";
import { readCase } from "../read/case.js";
import type { ServerTool } from "../start/start.js";

import { carriedOut, type CarryingHost } from "./carried.js";
import { readSaved, type SavedReader } from "./reading.js";
import { refuseUnadmitted, type TakenRun } from "./taken.js";

/** What the server has now. It can only carry out what a run was admitted with, and has no say in that. */
export interface SavedPreparingHost extends CarryingHost {
  readonly keys: KeyRing;
  /** The server's own tools. */
  readonly tools: readonly ServerTool[];
}

interface Preparing extends SavedPreparingHost, Pick<SavedReader, "reads"> {}

/** What the run was asked. Only a test of a saved case has that read, once. */
function askingOnce(host: Preparing, { id, body }: TakenRun) {
  const { selectors } = body;
  const { reads } = host;
  // No other run waits for its turn here, since it may have to end, or to stop, while another reads.
  const hasCase = selectors.basis.kind === "test" && selectors.basis.case !== null;
  const read = async (reading: Reading) => {
    const readProven = () =>
      readSaved({ id, reads, reading }, () => readCase(host.db, selectors)).catch(
        uncoded("The case could not be read"),
      );
    const proven = hasCase ? await readProven() : null;
    return savedEnvelope(body, proven);
  };
  let asked: Promise<SavedEnvelope> | undefined;
  return (reading: Reading) => (asked ??= read(reading));
}

/** Whether a run that has saved nothing is to do anything. One of an automation is entered there. */
async function isToRun(host: Preparing, run: TakenRun, reading: Reading) {
  const { workflow: automationId } = run.body;
  if (automationId === null) {
    await readSaved({ id: run.id, reads: host.reads, reading }, () => refuseUnadmitted(run, host.db));
    return true;
  }
  return (await enterAutomation(host.changes.sessions, { run, automationId }, reading)) === "run";
}

/** Read all else of a run that has saved nothing, or nothing if it is not to do anything. */
async function loaded(
  host: Preparing,
  run: TakenRun,
  { test }: SavedEnvelope,
  reading: Reading,
): Promise<LoadedRun | undefined> {
  const { id, body } = run;
  if (!(await isToRun(host, run, reading))) {
    return undefined;
  }
  const saved = await readSaved({ id, reads: host.reads, reading }, () => loadRun(host, body));
  return carriedOut(host, { owner: () => runOwner(id), body, test, reading }, saved);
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
