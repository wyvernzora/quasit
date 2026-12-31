import type { SystemDatabase } from "@dbos-inc/dbos-sdk/internal/system_database";
import type { PoolClient } from "pg";

import { guarded } from "../../store/failure.js";

/**
 * The library's own database, launched or not. Internal, since its public ways to cancel begin a transaction of their
 * own, which cannot be committed together with anything else.
 */
export type CancellingLibrary = Pick<SystemDatabase, "cancelWorkflows" | "isCockroach">;

/**
 * Let the library find out, once, what kind of database it has. A cancellation asks that on another session, and would
 * otherwise wait for one while it holds the run.
 */
export const prepareToCancel = (library: CancellingLibrary) => guarded(library.isCockroach());

/**
 * Cancel the run by the library's own statements, in the transaction that the session is in, with what these change of
 * the runs that wait for it. With a client given, release 5.9.0 sends everything there, begins and commits nothing and
 * tries nothing again. It answers nothing: a run that has ended is left as it is, and only the row tells. It would also
 * cancel a run that it gave up, and a workflow of anybody else.
 */
export const cancelInTransaction = (library: CancellingLibrary, session: PoolClient, runId: string) =>
  guarded(library.cancelWorkflows([runId], false, undefined, session));
