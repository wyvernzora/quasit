import { Pool } from "pg";

import { reconcileCancellation } from "../../../dist/durable/cancellation/reconcile.js";
import { askToCancel } from "../../../dist/durable/cancellation/request.js";
import type { Sessions } from "../../../dist/durable/changes/transaction.js";
import { databaseUrl } from "../store/admin.ts";

import { type Fate, losingCommits } from "./commits.ts";
import { launchedLibrary } from "./library.ts";

/** What is answered in place of a result when all has stopped at a commit. */
export const stopped = "stopped";

/**
 * Asks for the runs of the launched library to be cancelled and decides that, whose gates count as closed. All stops
 * for good at the first commit that is not to be answered.
 */
export function cancellationsOf(database: string) {
  const pool = new Pool({ connectionString: databaseUrl(database), max: 2 });
  const { signal } = new AbortController();
  const stopping = async (work: (sessions: Sessions) => Promise<unknown>, fates: readonly Fate[]) => {
    const { promise, resolve } = Promise.withResolvers<string>();
    const stop = () => {
      resolve(stopped);
      return new Promise<never>(() => undefined);
    };
    return Promise.race([work(losingCommits(pool, fates, stop)), promise]);
  };
  return {
    ask: (runId: string, fates: readonly Fate[] = []) =>
      stopping(sessions => askToCancel(sessions, { runId, actor: "ada", signal }), fates),
    decide: (runId: string, fates: readonly Fate[] = []) => {
      const host = { library: launchedLibrary(), closeGate: () => Promise.resolve() };
      return stopping(sessions => reconcileCancellation({ ...host, sessions }, runId, signal), fates);
    },
  };
}
