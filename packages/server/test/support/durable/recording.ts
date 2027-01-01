import { DBOS } from "@dbos-inc/dbos-sdk";

import type { Journal } from "@quasit/core";

import { workUnderWay } from "../../../dist/durable/closing.js";
import { openJournal } from "../../../dist/durable/journal/open.js";
import { type PrivateOperations, privateOperations } from "../../../dist/durable/private/operations.js";

import { builtRing } from "./built-ring.ts";
import { savedSteps } from "./library.ts";

let use: (journal: Journal, operations: PrivateOperations) => Promise<void>;
let now: () => number;
let operationsOf: (id: string) => PrivateOperations | Promise<PrivateOperations>;
/** The paths of the calls that the runs here are said to have sent. */
export const handedOff = new Set<string>();
const discover = () => Promise.resolve([]);

/** A run that opens its journal, and ends once `use` has. */
const recording = DBOS.registerWorkflow(
  async () => {
    const id = String(DBOS.workflowID);
    const steps = await savedSteps(id);
    const operations = await operationsOf(id);
    const recording = {
      id,
      keys: builtRing,
      keyId: "fake",
      maxBytes: 100_000,
      steps,
      discover,
      operations,
      handedOff,
      storing: workUnderWay(),
      stop: () => undefined,
      cutoff: new AbortController().signal,
      now,
    };
    const { journal } = await openJournal(recording);
    await use(journal, operations);
  },
  { name: "recording" },
);

/**
 * Do `work` with the journal of every attempt from now on, which times its steps by `clock`, and with the private state
 * that `restored` makes for the run.
 */
export const useJournals = (
  work: typeof use,
  clock = Date.now,
  restored: typeof operationsOf = () => privateOperations(clock),
) => {
  use = work;
  now = clock;
  operationsOf = restored;
};

/** Do `work` with the journal of a new run, inside the run. */
export async function withJournal(id: string, work: typeof use, clock?: typeof now) {
  useJournals(work, clock);
  const run = await DBOS.startWorkflow(recording, { workflowID: id })();
  await run.getResult();
}
