import { DBOS } from "@dbos-inc/dbos-sdk";

import type { Journal } from "@quasit/core";

import { workUnderWay } from "../../../dist/durable/closing.js";
import { openJournal } from "../../../dist/durable/journal/open.js";
import { savedSteps } from "../../../dist/durable/library.js";

import { builtRing } from "./built-ring.ts";

let use: (journal: Journal) => Promise<void>;
const discover = () => Promise.resolve([]);

/** A run that opens its journal, and ends once `use` has. */
const recording = DBOS.registerWorkflow(
  async () => {
    const id = String(DBOS.workflowID);
    const steps = await savedSteps(id);
    const recording = {
      id,
      keys: builtRing,
      keyId: "fake",
      maxBytes: 100_000,
      steps,
      discover,
      storing: workUnderWay(),
    };
    const { journal } = await openJournal(recording);
    await use(journal);
  },
  { name: "recording" },
);

/** Do `work` with the journal of every attempt from now on. */
export const useJournals = (work: typeof use) => {
  use = work;
};

/** Do `work` with the journal of a new run, inside the run. */
export async function withJournal(id: string, work: (journal: Journal) => Promise<void>) {
  useJournals(work);
  const run = await DBOS.startWorkflow(recording, { workflowID: id })();
  await run.getResult();
}
