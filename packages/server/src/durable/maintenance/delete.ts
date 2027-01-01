import type { DBOS } from "@dbos-inc/dbos-sdk";

import { codes, QuasitError } from "@quasit/core";

import { guarded, validText } from "../../store/failure.js";
import { unlessAborted } from "../cancellation/gate.js";
import { inTransaction } from "../cancellation/transaction.js";
import type { Sessions } from "../changes/transaction.js";
import { forgetLocalChanges } from "../local-change.js";

import { type Look, lookForRows } from "./look.js";

export interface DeletingHost {
  /** Sessions on the primary that the library writes to. */
  readonly sessions: Sessions;
  /** The launched library. */
  readonly library: Pick<typeof DBOS, "deleteWorkflows">;
}

/** The library deletes all that it is given in one transaction, which this keeps short. */
const maxWorkflows = 100;

/**
 * Have the library delete these workflows and not their children, then look in the database which of them are gone.
 * What the library answers proves nothing. Only for workflows that have ended, of which no execution is left and whose
 * IDs are never used again: the caller has made sure of that, and the library does not ask.
 *
 * It may be called again with the same workflows, and after a failure it has to be: they may be deleted or not. An
 * abort ends the wait, but the library can still delete them afterwards. Not for use inside a run.
 */
export async function deleteWorkflows(
  { sessions, library }: DeletingHost,
  given: readonly string[],
  signal: AbortSignal,
): Promise<Look> {
  // The caller may use its array again while this waits.
  const ids = [...given];
  if (ids.length > maxWorkflows) {
    throw new QuasitError(codes.invalid, `At most ${String(maxWorkflows)} workflows are deleted at once`);
  }
  validText(...ids);
  signal.throwIfAborted();
  await unlessAborted(signal, deleteByLibrary(library, ids, signal));
  return inTransaction(sessions, { signal, work: session => lookForRows(session, ids) });
}

async function deleteByLibrary(library: DeletingHost["library"], ids: readonly string[], signal: AbortSignal) {
  await guarded(library.deleteWorkflows([...ids], false));
  // Last, since an execution that no longer finds its run keeps no further answer. One that fails, as when a change is
  // under way for too long, fails the whole batch.
  for (const id of ids) {
    signal.throwIfAborted();
    await guarded(forgetLocalChanges(id));
  }
}
