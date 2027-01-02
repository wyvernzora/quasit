import { codes, QuasitError } from "@quasit/core";

import type { LibraryLog } from "../../durable/library-log.js";
import { openDatabase } from "../../durable/start-up/database.js";
import { emptySettingsDigest } from "../../saved/activate/settings/form.js";
import { membershipDigest } from "../../saved/save/membership.js";
import { limitedPool } from "../../store/open/pool.js";
import type { PostgresStores } from "../../store/open/postgres.js";
import { initializeInstallation, openInstallation, takeInstallation } from "../../store/saved/bootstrap.js";
import { applySavedTables } from "../../store/saved/tables.js";

/** For the lists of runs and their figures. Whatever else the library is asked here uses the session of whoever asks. */
const librarySessions = 4;

/** What reaches the database beside the stores. None of it holds the lock. */
export async function openSessions(url: string, log: LibraryLog) {
  const library = await openDatabase({ url, sessions: librarySessions }, log);
  const reads = limitedPool(url);
  const changes = limitedPool(url);
  return {
    /** Each statement on its own, which waits for no decision. */
    reads: reads.pool,
    /** For transactions of runs, of requests to cancel one and of what deletes old records. */
    changes: changes.pool,
    library: library.client,
    close: async () => {
      const closed = await Promise.allSettled([library.close(), reads.close(), changes.close()]);
      for (const one of closed) {
        if (one.status === "rejected") {
          throw new QuasitError(codes.unavailable, "The sessions of the server did not end");
        }
      }
    },
  };
}

export type OpenedSessions = Awaited<ReturnType<typeof openSessions>>;

/**
 * Create what tables there are not and take the installation over from the server before: the one that is stored, or the
 * new one of an empty database.
 */
export async function storedInstallation({ decide }: Pick<PostgresStores, "decide">) {
  await decide(({ db }) => applySavedTables(db));
  return decide(async ({ db }) => {
    const empty = { membership: membershipDigest({ tasks: [], cases: [] }), settings: emptySettingsDigest };
    const installation = (await openInstallation(db)) ?? (await initializeInstallation(db, empty));
    await takeInstallation(db);
    return installation;
  });
}
