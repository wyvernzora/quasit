import { DBOS } from "@dbos-inc/dbos-sdk";

import type { Journal } from "@quasit/core";

import { openJournal } from "../../../dist/durable/journal/open.js";

import { builtRing } from "./built-ring.ts";

let use: (journal: Journal) => Promise<void>;

/** A run that opens its journal, and ends once `use` has. */
const recording = DBOS.registerWorkflow(
  async () => {
    const id = String(DBOS.workflowID);
    const { journal } = await openJournal({ id, keys: builtRing, keyId: "fake", maxBytes: 100_000 });
    await use(journal);
  },
  { name: "recording" },
);

/** Do `work` with the journal of a new run, inside the run. */
export async function withJournal(id: string, work: (journal: Journal) => Promise<void>) {
  use = work;
  const run = await DBOS.startWorkflow(recording, { workflowID: id })();
  await run.getResult();
}
