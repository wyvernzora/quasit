import { codes, QuasitError } from "@quasit/core";

import { savedApi } from "../../api/saved/app.js";
import type { CloseResult } from "../../durable/closing.js";
import type { GuardedInstallation } from "../../durable/discovery/sending/drivers.js";
import type { RunsState } from "../../durable/runs.js";

import { closeOf } from "./close.js";
import { checkedConfig, type SavedServerConfig } from "./config.js";
import { openChecks, type Opening, openRuns, openStored, part, Standing } from "./parts.js";
import { principal, servicesOf } from "./services.js";
import { keepUp } from "./upkeep.js";

export interface SavedServer {
  /** The operations on saved tasks, which answer `unavailable` once the server closes. */
  readonly api: ReturnType<typeof savedApi>;
  /** Whether runs are carried out, or why not. Without them nothing can be started. */
  readonly runs: RunsState;
  /** Resolves if the lock is lost, once the close that this brings about has begun. Another server can have it then. */
  readonly lost: Promise<void>;
  /**
   * Close everything, once. The first call gives the runs the grace, and a second one ends that. Whoever serves `api`
   * stops to do so before. `abandoned` says that some of a run still goes on, for which the process has to end.
   */
  readonly close: () => Promise<CloseResult>;
}

/** What is live, of which each change that has committed is told to `onCommitted`. */
function followed(live: GuardedInstallation, onCommitted: () => void) {
  const close: GuardedInstallation["gates"]["close"] = (generation, affected) => {
    const outcome = live.gates.close(generation, affected);
    const committed = () => {
      outcome.committed();
      onCommitted();
    };
    return { ...outcome, committed };
  };
  return {
    gates: { ...live.gates, close },
    state: () => live.state(),
    prepare: (gates: readonly string[]) => live.prepare(gates),
  };
}

async function openParts(opening: Opening) {
  const { config, standing, opened } = opening;
  const stored = await openStored(opening);
  const { stores, sessions, sealed, installationId, live, inference } = stored;
  const { decide } = stores;
  const { rules, checks, contracts, operating } = await openChecks(opening, stored);
  const runs = await openRuns(opening, stored);
  const requireStarts = () => {
    if (!standing.isReady() || runs.state.status === "held") {
      throw new QuasitError(codes.unavailable, "No run can be started now");
    }
  };
  const isReady = () => standing.isReady();
  const followedLive = followed(live, () => opened.upkeep?.wake());
  const served = {
    ...{ config, installationId, decide, sessions, sealed, rules, operating, checks },
    isReady,
    requireStarts,
  };
  const api = savedApi(servicesOf({ ...served, live: followedLive }));
  const { reads } = sessions;
  const rechecking = { decide, reads, rules, checks: checks.selections, actor: principal };
  await part(opening, "upkeep", "The live tasks could not be looked after", () =>
    keepUp({ live, reads, inference, contracts, log: config.log }, rechecking),
  );
  standing.requireLock();
  runs.ready();
  standing.isOpen = true;
  return { api, runs: runs.state, lost: stores.lost };
}

/**
 * Open all that serves saved tasks, on a database that no other server has: what is stored, what is live, the checks,
 * the runs and the operations. It rejects only for a wrong configuration, for the database, its lock or the inference
 * driver when they cannot be had, and for live settings that are damaged. What is wrong with a task or a connection is
 * told by the log and the API.
 */
export async function openSavedServer(given: SavedServerConfig): Promise<SavedServer> {
  const config = await checkedConfig(given);
  const standing = new Standing();
  const opening: Opening = { given, config, standing, opened: {} };
  const { close, closeNow } = closeOf(opening.opened, standing.closing, config.graceMs);
  try {
    const { lost, ...served } = await openParts(opening);
    return {
      ...served,
      lost: lost.then(() => {
        config.log({ level: "error", msg: "database lost" });
        // Another server may have the lock now, and with it the runs.
        void closeNow().catch(() => undefined);
      }),
      close,
    };
  } catch (error) {
    await closeNow().catch(() => undefined);
    throw error;
  }
}
