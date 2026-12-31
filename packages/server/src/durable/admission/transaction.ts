import type { DBOSClient, EnqueueWorkflowOptions } from "@dbos-inc/dbos-sdk";

import type { PostgresStores } from "../../store/open/postgres.js";
import type { Queryable } from "../../store/queryable.js";

/** The library's client, and the stores' `decide`. Both must be opened on one URL: runs are queued where `decide` is. */
export interface TransactionDatabase {
  readonly client: DBOSClient;
  readonly decide: PostgresStores["decide"];
}

export interface Transaction {
  /** What is written here is committed or rolled back with the runs that are queued. */
  readonly db: Queryable;
  /**
   * Queue a run, which does not exist until the commit. An ID in use is refused, which rolls all back, whatever the run
   * that has it was given.
   */
  readonly enqueue: (options: Omit<EnqueueWorkflowOptions, "workflowIDReusePolicy">, input: string) => Promise<void>;
}

/**
 * Do `work` in one transaction on the session that holds the server's lock, so that what it writes and the runs it
 * queues come to exist together or not at all, and only while the lock is held. Settles as `decide` does.
 *
 * What `work` has begun when it settles is waited for. A query sent, or a run queued, after that is refused.
 */
export function inTransaction<Result>(
  { client: library, decide }: TransactionDatabase,
  work: (transaction: Transaction) => Promise<Result>,
): Promise<Result> {
  return decide(({ db, onSession }) =>
    work({
      db,
      enqueue: (options, input) =>
        onSession(async session => {
          // Without this the library keeps the other run and says nothing.
          const refusing = { ...options, workflowIDReusePolicy: "reject" } as const;
          await library.enqueueInTransaction(session, refusing, input);
        }),
    }),
  );
}
