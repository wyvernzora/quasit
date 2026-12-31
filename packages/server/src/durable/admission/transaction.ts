import type { DBOSClient, EnqueueWorkflowOptions } from "@dbos-inc/dbos-sdk";
import type { PoolClient } from "pg";

import type { Queryable } from "../../store/queryable.js";

/** The library's database, as the transaction needs it. The pool lends out one session, which a `query` of it does not. */
export interface TransactionDatabase {
  readonly client: DBOSClient;
  /**
   * A pool with a `verify` hook lends a session it has just opened only once the hook is done, and until then only the
   * hook can listen to it: the library's own does, and with one that does not, a session lost there ends the process.
   */
  readonly pool: { connect(lend: (error: Error | undefined, session: PoolClient | undefined) => void): void };
}

export interface Transaction {
  /** What is written here is committed or rolled back with the runs that are queued. */
  readonly db: Queryable;
  /**
   * Queue a run, which does not exist until the commit. The library's options hold as they are: unless they reject an
   * ID in use, the run that has it is kept and none is queued.
   */
  enqueue(options: EnqueueWorkflowOptions, input: string): Promise<void>;
}

/** The commit was not confirmed, so all of the transaction may have been committed, or nothing. */
export class UnknownCommitError extends Error {
  override name = "UnknownCommitError";

  constructor(cause: unknown) {
    super("It is not known whether the transaction was committed", { cause });
  }
}

/**
 * Do `work` in one transaction on the library's database, so that what it writes and the runs it queues come to exist
 * together or not at all. Resolves with its answer once that is committed.
 *
 * If `work` throws, all is rolled back and what it threw comes out as it is. An `UnknownCommitError` says that the
 * outcome is not known. Nothing is tried again.
 *
 * `work` awaits all it sends through `db`, also when some of it fails. A run it has begun to queue when it settles is
 * waited for, and one that cannot be queued rolls all back, whether or not `work` handles that. A query sent, or a run
 * queued, after `work` has settled is outside the transaction.
 */
export async function inTransaction<Result>(
  { client: library, pool }: TransactionDatabase,
  work: (transaction: Transaction) => Promise<Result>,
): Promise<Result> {
  const session = await borrow(pool);
  const queued: Promise<void>[] = [];
  let result: Result;
  try {
    await session.query("BEGIN");
    result = await work({
      db: session,
      enqueue(options, input) {
        const run = library.enqueueInTransaction(session, options, input).then(() => undefined);
        // It can reject before it is awaited below, which would end the process. Of a run that is queued after `work`
        // has settled, only who awaits this call hears.
        run.catch(() => undefined);
        queued.push(run);
        return run;
      },
    });
    await Promise.all(queued);
  } catch (error) {
    // The library sends a run only after a while, and once rolled back it would be on its own.
    await Promise.allSettled(queued);
    await rollBack(session);
    throw error;
  }
  await commit(session);
  return result;
}

/** The pool stops listening while it lends a session out, and the event would then end the process. Queries reject too. */
const ignoreLostSession = () => undefined;

/** The session can be lost as soon as it is lent, before a promise of it would be answered, so it is listened to at once. */
function borrow(pool: TransactionDatabase["pool"]) {
  const { promise, resolve, reject } = Promise.withResolvers<PoolClient>();
  pool.connect((error, session) => {
    if (session) {
      session.on("error", ignoreLostSession);
      resolve(session);
    } else {
      reject(error ?? new Error("The pool lent no session"));
    }
  });
  return promise;
}

/** The pool destroys a session that comes back as broken. */
function giveBack(session: PoolClient, broken?: true) {
  session.removeListener("error", ignoreLostSession);
  session.release(broken);
}

async function rollBack(session: PoolClient) {
  try {
    await session.query("ROLLBACK");
  } catch {
    // Why the transaction is rolled back is what is worth reading.
    giveBack(session, true);
    return;
  }
  giveBack(session);
}

async function commit(session: PoolClient) {
  let outcome: string;
  try {
    outcome = (await session.query("COMMIT")).command;
  } catch (error) {
    giveBack(session, true);
    throw new UnknownCommitError(error);
  }
  giveBack(session);
  // Postgres answers so, without an error, when a statement had failed and `work` went on.
  if (outcome === "ROLLBACK") {
    throw new Error("The transaction was rolled back, since a statement in it had failed");
  }
}
