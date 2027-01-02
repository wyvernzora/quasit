import type { SystemDatabase } from "@dbos-inc/dbos-sdk/internal/system_database";
import type { PoolClient } from "pg";

import { guarded } from "../../store/failure.js";
import type { RunWait } from "../../store/waits/store.js";
import type { Sessions } from "../changes/transaction.js";

/** What runs are moved to and from their waits with. */
export interface MovingHost {
  readonly sessions: Sessions;
  /**
   * The library's own database. Internal, since its public way to resume a run begins a transaction of its own, which
   * cannot be committed together with the row of a wait.
   */
  readonly library: Pick<SystemDatabase, "resumeWorkflows">;
}

/**
 * Put the run on the queue by the library's own statements, in the transaction that the session is in. With a client
 * given, release 5.9.0 sends everything there, begins and commits nothing and tries nothing again. The run loses its
 * claim and its deadline, of which the next claim sets a new one, a whole time limit from then. It also loses the count
 * of its attempts, so those that `maxRecoveryAttempts` allows begin anew with each wait.
 *
 * The caller holds the run and has seen that it may be moved: this would take it from the execution that has it, and
 * revive one that was cancelled.
 */
export const moveRun = (library: MovingHost["library"], session: PoolClient, runId: string, queue: string) =>
  guarded(library.resumeWorkflows([runId], queue, undefined, undefined, session));

export const hasEnded = ({ outcome, runEnd }: RunWait) => outcome !== null || runEnd !== null;
