import { type CancellationIntent, readCancellations } from "../../../store/cancellation/store.js";
import { guarded } from "../../../store/failure.js";
import type { Queryable } from "../../../store/queryable.js";
import type { RunMetadata, RunMetadataSources } from "../metadata.js";

import type { RunFacts } from "./classification.js";

/** What was decided of runs when each was first taken off the queue. */
export interface SkipSource {
  /** Why those of the runs did nothing that were skipped, by run ID, in one read. It rejects if it cannot tell. */
  readMany(runIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

export interface FactSources {
  /** The database with the server's own tables. */
  readonly db: Queryable;
  readonly skips: SkipSource;
}

/** What classified runs are read from. */
export interface RunSources extends RunMetadataSources, FactSources {}

/**
 * What is recorded of the runs, in one read of each source. Read it after the runs were listed: a confirmed request is
 * committed with the end that it explains, so none is missed. Rejects as unavailable if a source cannot tell.
 *
 * Nothing stored proves yet that a deadline ended a run, so none is said to.
 */
export async function readFacts({ db, skips }: FactSources, runs: readonly RunMetadata[]): Promise<RunFacts> {
  if (runs.length === 0) {
    return { stops: new Map(), skips: new Map() };
  }
  const ids = runs.map(({ id }) => id);
  // Asynchronous, so that a source that throws at once fails as one that rejects, and no other read is left alone.
  const skipsOf = async () => skips.readMany(ids);
  const [intents, skipped] = await Promise.all([guarded(readCancellations(db, ids)), guarded(skipsOf())]);
  return { stops: operatorStops(intents.values()), skips: skipped };
}

/** A request that is pending or lost says nothing of how its run ended. */
function operatorStops(intents: Iterable<CancellationIntent>) {
  const confirmed = [...intents].filter(({ resolution }) => resolution === "confirmed");
  return new Map(confirmed.map(({ runId }) => [runId, "operator" as const]));
}
