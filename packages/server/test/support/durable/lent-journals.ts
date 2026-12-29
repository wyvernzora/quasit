import { AsyncLocalStorage } from "node:async_hooks";

import { evaluateRun as evaluate, type Journal, type JournalBodies, type JournalStep } from "@quasit/core";

export * from "@quasit/core";

/** What an evaluation was given last, with the context of its run. */
let lent: { readonly journal: Journal; readonly inRun: ReturnType<typeof AsyncLocalStorage.snapshot> } | undefined;

/** In place of core's own for `evaluation.js`, in a process that `lend-journals.ts` is loaded into. */
export const evaluateRun: typeof evaluate = (host, run, journal) => {
  lent = { journal, inRun: AsyncLocalStorage.snapshot() };
  return evaluate(host, run, journal);
};

/** Record a step in the latest evaluation's journal, in the context of its run, as whoever kept the journal could. */
export async function recordInLent({ step, body }: { step: JournalStep; body: JournalBodies[JournalStep["kind"]] }) {
  if (!lent) {
    throw new Error("The process has evaluated no run");
  }
  const { journal, inRun } = lent;
  await inRun(() => journal.record(0, journal.name(step), step, () => Promise.resolve(body)));
}
