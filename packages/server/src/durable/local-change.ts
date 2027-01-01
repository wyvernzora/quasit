import { DBOS } from "@dbos-inc/dbos-sdk";
import { getTransactionalDataSource } from "@dbos-inc/dbos-sdk/internal/decorators";
import { NodePostgresDataSource } from "@dbos-inc/node-pg-datasource";

import type { Queryable } from "../store/queryable.js";

import { isSafeFailure, safeFailure } from "./safe-failure.js";

/** Read by the data source at each launch, so set the URL before one. */
export const localChangePool = {
  connectionString: "",
  // ponytail: one change at a time for the whole process, so each sees the one before it, as the stores' own queues
  // have it; more sessions need the stores to order claims in the database, and a bounded retry of a deadlock.
  max: 1,
  // As the library's own. It also limits the wait for the one session, after which the data source tries again.
  connectionTimeoutMillis: 10_000,
};

/** Registered when this file is loaded, since the library takes one of a name per process, and none once launched. */
const dataSource = new NodePostgresDataSource("quasit-local-changes", localChangePool);

/**
 * Change the database the runs are kept in, as the step `name` of the run that calls this. What `change` does through
 * `db` is committed with its answer, so a body that is executed again gets that answer and nothing is changed twice.
 * An evaluated run that has saved a step is not evaluated again. If `change` throws, nothing is changed and the run gets
 * a `SafeFailure`, the same one each time. What the library itself fails with, as when the run was cancelled, passes as
 * it is, since the library acts on it.
 *
 * Nothing sent through `db` leaves the transaction: a query that comes after that has ended is refused. A refusal that
 * nothing handles ends the process, so `change` awaits all it starts, also when some of it fails.
 *
 * `change` may be called again when its transaction was rolled back, as after a lost connection, so it must do nothing
 * else.
 */
export async function localChange(name: string, change: (db: Queryable) => Promise<string>) {
  if (!DBOS.isWithinWorkflow()) {
    // The library would commit the change and keep no answer.
    throw new Error("A local change belongs to a run");
  }
  const executed = async () => {
    const { db, end } = lend(dataSource.client);
    try {
      return await change(db);
    } catch (error) {
      // Here, since the data source stores what is thrown, and retries for ever what carries some codes of Postgres.
      throw safeFailure(error);
    } finally {
      end();
    }
  };
  try {
    return await dataSource.runTransaction(executed, { name });
  } catch (error) {
    // The data source gives a stored failure back without its code.
    throw isSafeFailure(error) ? safeFailure(error) : error;
  }
}

/**
 * Have the data source delete the answers that it keeps of the run's changes, apart from the library's steps. It does so
 * itself only when a run succeeds or fails, and the library does not when it deletes a run. It waits up to 10 seconds
 * for a change of another run that is under way, and then fails.
 */
export const forgetLocalChanges = async (id: string) => {
  await getTransactionalDataSource(dataSource.name).deleteCheckpoints?.(id, 0);
};

/** The client until `end`. A query sent on it later would be outside the transaction, or in that of another change. */
function lend(client: Queryable) {
  let hasEnded = false;
  const db: Queryable = {
    query: async (text, values) => {
      if (hasEnded) {
        throw new Error("The local change has ended");
      }
      return client.query(text, values);
    },
  };
  return {
    db,
    end: () => {
      hasEnded = true;
    },
  };
}
